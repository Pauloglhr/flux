/**
 * Conciliação: transforma as linhas lidas em uma proposta revisável e, depois da revisão,
 * nos registros a gravar. Nada é gravado sem confirmação.
 *
 * Regras principais:
 * - IDs determinísticos: reimportar o mesmo arquivo gera os mesmos IDs, então nada duplica.
 * - Compra igual lançada à mão (mesmo cartão, valor ±1 centavo, data ±3 dias ou nome parecido) → "já lançada".
 * - Parcela k/n: identifica a compra pela chave (estabelecimento, n, mês da 1ª parcela, valor).
 *   Se a compra já existe, não recria nada; se não existe, cria só as parcelas k..n (as anteriores
 *   ficaram em faturas passadas).
 * - Duas compras reais iguais no mesmo arquivo continuam sendo duas (índice de ocorrência no ID).
 * - Pagamentos de fatura vêm desmarcados: eles saem de uma conta e você pode já tê-los registrado.
 */
import { addMonthsYM, diffDays, type CivilDate, type YearMonth } from '../core/dates';
import { invoiceMonthFor } from '../core/cards';
import { base, uid } from '../core/ops';
import { alive, type Account, type Card, type CategoryRule, type DataSet, type Env, type ImportBatch, type Transaction } from '../core/types';
import { suggestCategory, ruleKey, type CategorySource } from './categorize';
import { merchantKey, similarity, stripInstallment } from './text';
import type { ParsedLine, ParsedStatement } from './types';

export type ProposalStatus =
  | 'nova' // será criada
  | 'ja-importada' // mesmo ID já existe (reimportação)
  | 'duplicada' // parece um lançamento manual existente
  | 'parcela-existente' // parcela de compra que já está no Flux
  | 'pagamento' // pagamento de fatura
  | 'fatura'; // no extrato: parece pagamento de fatura de cartão

export interface Proposal {
  idx: number;
  line: ParsedLine;
  status: ProposalStatus;
  include: boolean;
  categoryId: string | null;
  categorySource: CategorySource;
  match: Transaction | null;
  /** cartão: mês da fatura desta linha; pagamento: fatura que ele quita */
  invoiceMonth: YearMonth | null;
  note: string;
  /** ID que será usado ao criar (estável entre importações) */
  id: string;
  groupId: string | null;
}

export type Target = { type: 'card'; card: Card } | { type: 'account'; account: Account };

/* --------------------------------------------------------------- hashing */

function hash(s: string): string {
  // FNV-1a 32 bits, duas passadas com sementes diferentes → 16 hex
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/* ---------------------------------------------------------- mês da fatura */

/**
 * Mês da fatura de um arquivo. PDF de fatura fechada traz o vencimento; CSV/OFX de fatura aberta não:
 * aí usamos o ciclo do cartão aplicado à compra mais recente do arquivo.
 */
export function resolveInvoiceMonth(st: ParsedStatement, card: Card): YearMonth {
  if (st.invoiceMonth) return st.invoiceMonth;
  const dates = st.lines.filter((l) => (l.kind === 'compra' || l.kind === 'encargo') && l.dateIsPurchase).map((l) => l.date).sort();
  const last = dates[dates.length - 1] ?? st.lines.map((l) => l.date).sort().pop()!;
  return invoiceMonthFor(card, last);
}

/* --------------------------------------------------------------- proposta */

export function buildProposal(st: ParsedStatement, target: Target, invoiceMonth: YearMonth | null, data: DataSet): Proposal[] {
  const env: Env = target.type === 'card' ? target.card.env : target.account.env;
  const ctx = { rules: data.rules, categories: data.categories, transactions: data.transactions };
  const existingById = new Map(alive(data.transactions).map((t) => [t.id, t]));
  const used = new Set<string>(); // lançamentos existentes já casados com alguma linha
  const occurrence = new Map<string, number>();
  const targetId = target.type === 'card' ? target.card.id : target.account.id;

  return st.lines.map((line, idx) => {
    const key = merchantKey(line.description);
    const occKey = `${line.date}|${line.amount}|${key}|${line.kind}`;
    const occ = occurrence.get(occKey) ?? 0;
    occurrence.set(occKey, occ + 1);
    const p: Proposal = {
      idx, line, status: 'nova', include: true, categoryId: null, categorySource: null, match: null,
      invoiceMonth: target.type === 'card' ? invoiceMonth : null, note: '',
      id: `imp-${hash(`${targetId}|${occKey}|${occ}`)}`, groupId: null,
    };

    /* ----- pagamentos de fatura */
    if (line.kind === 'pagamento') {
      p.status = 'pagamento';
      p.include = false;
      p.invoiceMonth = target.type === 'card' && invoiceMonth ? (st.type === 'fatura' ? addMonthsYM(invoiceMonth, -1) : invoiceMonth) : null;
      p.note = 'Pagamento de fatura. Já sai da sua conta; marque só se ainda não registrou.';
      const dup = target.type === 'card' && alive(data.transactions).find((t) =>
        t.kind === 'pagamento_fatura' && t.cardId === target.card.id && Math.abs(t.amount - line.amount) <= 1 && Math.abs(diffDays(t.date, line.date)) <= 3);
      if (dup) { p.match = dup; p.note = 'Pagamento já registrado no Flux.'; }
      return p;
    }

    /* ----- extrato de conta */
    if (target.type === 'account') {
      if (line.bankId) p.id = `ofx-${hash(`${targetId}|${line.bankId}`)}`;
      const kind = line.kind === 'receita' ? 'receita' : 'despesa';
      if (/fatura|cart[aã]o de cr[eé]dito|pagto cart|pag fat/i.test(line.description) && kind === 'despesa') {
        p.status = 'fatura';
        p.include = false;
        p.note = 'Parece pagamento de fatura de cartão. Registre-o na tela do cartão para não contar o gasto duas vezes.';
      }
      if (existingById.has(p.id)) { p.status = 'ja-importada'; p.include = false; p.match = existingById.get(p.id)!; p.note = 'Já importado antes.'; return p; }
      const manual = findManual(line, data.transactions, used, (t) => t.accountId === targetId && !t.cardId && t.kind === kind);
      if (manual) { p.status = 'duplicada'; p.include = false; p.match = manual; used.add(manual.id); p.note = `Parece com "${manual.description}" já lançado.`; }
      const s = suggestCategory(line.description, env, kind, ctx);
      p.categoryId = manual?.categoryId ?? s.categoryId;
      p.categorySource = manual?.categoryId ? 'historico' : s.source;
      return p;
    }

    /* ----- cartão: compras, encargos, créditos */
    const card = target.card;
    const kindTx = line.kind === 'credito' ? 'estorno' : 'despesa';
    const s = suggestCategory(line.description, env, 'despesa', ctx);
    p.categoryId = s.categoryId;
    p.categorySource = s.source;

    if (line.installment && line.kind === 'compra' && invoiceMonth && /^antecipada/i.test(line.description)) {
      // Parcela antecipada: pertence à mesma compra de outra linha (k−1) ou a uma compra já no Flux.
      const { k, n } = line.installment;
      const sibling = st.lines.findIndex((o) => o !== line && o.installment?.n === n && o.installment.k < k && !/^antecipada/i.test(o.description)
        && merchantKey(stripInstallment(o.description)) === merchantKey(stripInstallment(line.description)));
      if (sibling >= 0) {
        const o = st.lines[sibling];
        const start = addMonthsYM(invoiceMonth, -(o.installment!.k - 1));
        p.groupId = `impg-${hash(`${card.id}|${merchantKey(stripInstallment(o.description))}|${n}|${start}|${Math.round(o.amount / 100)}`)}`;
        p.id = `${p.groupId}-${k}`;
        p.note = `Parcela ${k}/${n} antecipada para esta fatura.`;
        if (existingById.has(p.id)) {
          const ex = existingById.get(p.id)!;
          p.status = 'parcela-existente'; p.match = ex; used.add(ex.id); p.include = ex.invoiceMonth !== invoiceMonth;
          p.note = p.include ? `Parcela ${k}/${n} antecipada: move da fatura de ${ex.invoiceMonth} para esta.` : `Parcela ${k}/${n} já está nesta fatura.`;
        }
        return p;
      }
      const ex = alive(data.transactions).find((t) => !used.has(t.id) && t.cardId === card.id && t.kind === 'despesa'
        && t.installments === n && t.installment === k && similarity(t.description, line.description) >= 0.5);
      if (ex) {
        used.add(ex.id);
        p.status = 'parcela-existente'; p.match = ex; p.include = ex.invoiceMonth !== invoiceMonth; p.categoryId = ex.categoryId ?? p.categoryId;
        p.note = p.include ? `Parcela ${k}/${n} antecipada: move da fatura de ${ex.invoiceMonth} para esta.` : `Parcela ${k}/${n} já está nesta fatura.`;
        return p;
      }
      p.note = `Parcela ${k}/${n} antecipada (compra não encontrada no Flux): cria só esta parcela.`;
      return p;
    }

    if (line.installment && line.kind === 'compra' && invoiceMonth) {
      const { k, n } = line.installment;
      const start = addMonthsYM(invoiceMonth, -(k - 1));
      p.groupId = `impg-${hash(`${card.id}|${merchantKey(stripInstallment(line.description))}|${n}|${start}|${Math.round(line.amount / 100)}`)}`;
      p.id = `${p.groupId}-${k}`;
      if (existingById.has(p.id)) {
        const ex = existingById.get(p.id)!;
        p.status = 'parcela-existente'; p.include = Math.abs(ex.amount - line.amount) > 0; p.match = ex; used.add(ex.id);
        p.categoryId = ex.categoryId ?? p.categoryId;
        p.note = p.include ? `Parcela ${k}/${n} já existe com valor diferente; marque para ajustar.` : `Parcela ${k}/${n} já está no Flux.`;
        return p;
      }
      // compra parcelada lançada à mão no Flux
      const manualInst = alive(data.transactions).find((t) =>
        !used.has(t.id) && t.cardId === card.id && t.kind === 'despesa' && t.installments === n && t.installment === k
        && Math.abs(t.amount - line.amount) <= 2 && t.invoiceMonth && Math.abs(monthDiff(t.invoiceMonth, invoiceMonth)) <= 1
        && similarity(t.description, line.description) >= 0.4);
      if (manualInst) {
        used.add(manualInst.id);
        p.status = 'parcela-existente'; p.include = false; p.match = manualInst; p.categoryId = manualInst.categoryId ?? p.categoryId;
        p.note = `Parcela ${k}/${n} de "${manualInst.description}" já lançada.`;
        return p;
      }
      p.note = k === 1 ? `Compra em ${n}x: cria as ${n} parcelas.` : `Parcela ${k}/${n}: cria da ${k}ª à ${n}ª (as anteriores ficaram em faturas passadas).`;
      return p;
    }

    if (existingById.has(p.id)) { p.status = 'ja-importada'; p.include = false; p.match = existingById.get(p.id)!; p.note = 'Já importado antes.'; return p; }
    const manual = findManual(line, data.transactions, used, (t) => t.cardId === card.id && t.kind === kindTx && (!t.groupId || t.installments === 1));
    if (manual) {
      used.add(manual.id);
      p.status = 'duplicada'; p.include = false; p.match = manual; p.categoryId = manual.categoryId ?? p.categoryId;
      p.note = `Parece com "${manual.description}" já lançado em ${manual.date.split('-').reverse().join('/')}.`;
    }
    if (line.kind === 'credito' && !manual) p.note = 'Crédito/estorno: abate o gasto na fatura.';
    return p;
  });
}

function monthDiff(a: YearMonth, b: YearMonth): number {
  const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
  return (ya - yb) * 12 + (ma - mb);
}

/** Lançamento manual equivalente: valor ±1 centavo e (data ±1 dia, ou data ±3 dias com nome parecido). */
function findManual(line: ParsedLine, txs: Transaction[], used: Set<string>, scope: (t: Transaction) => boolean): Transaction | null {
  let best: { t: Transaction; score: number } | null = null;
  for (const t of alive(txs)) {
    if (used.has(t.id) || t.importBatch || !scope(t) || t.status === 'cancelado') continue;
    if (Math.abs(t.amount - line.amount) > 1) continue;
    const dd = Math.abs(diffDays(t.date, line.date));
    const sim = similarity(t.description, line.description);
    const ok = dd <= 1 || (dd <= 3 && sim >= 0.5);
    if (!ok) continue;
    const score = sim * 2 - dd * 0.3;
    if (!best || score > best.score) best = { t, score };
  }
  return best?.t ?? null;
}

/* ------------------------------------------------------------- gravação */

export interface ImportResult {
  create: Transaction[];
  update: Transaction[];
  rules: CategoryRule[];
  batch: ImportBatch;
}

const blankTx = (): Omit<Transaction, keyof ReturnType<typeof base>> => ({
  kind: 'despesa', env: 'pessoal', date: '', amount: 0, description: '', categoryId: null, accountId: null, toAccountId: null,
  cardId: null, invoiceMonth: null, groupId: null, installment: 1, installments: 1, totalAmount: 0, status: 'liquidado',
  dueDate: null, method: 'pix', projectId: null, essential: null, notes: '', importBatch: null,
});

/** Monta os registros a gravar a partir das linhas marcadas. */
export function buildRecords(
  proposals: Proposal[], target: Target, st: ParsedStatement, fileName: string, data: DataSet, invoiceMonth: YearMonth | null,
): ImportResult {
  const batchId = `lote-${uid()}`;
  const create: Transaction[] = [];
  const update: Transaction[] = [];
  const rules = new Map<string, CategoryRule>();
  const env: Env = target.type === 'card' ? target.card.env : target.account.env;
  const existingIds = new Set(alive(data.transactions).map((t) => t.id));
  const note = `Importado de ${st.sourceLabel}`;
  // parcelas antecipadas: ficam na fatura atual em vez do mês previsto
  const anticipated = new Map<string, YearMonth>();
  for (const p of proposals) if (p.include && invoiceMonth && /^antecipada/i.test(p.line.description) && p.line.installment) anticipated.set(p.id, invoiceMonth);

  for (const p of proposals.filter((x) => x.include)) {
    const l = p.line;

    // aprendizado: guarda a categoria escolhida para o estabelecimento
    if (p.categoryId && l.kind !== 'pagamento' && p.categorySource !== 'regra') {
      const key = ruleKey(l.description);
      if (key) {
        const existing = alive(data.rules).find((r) => r.key === key && r.env === env);
        rules.set(key, existing ? { ...existing, categoryId: p.categoryId } : { ...base(), key, env, categoryId: p.categoryId });
      }
    }

    if (p.status === 'parcela-existente' && p.match) {
      // ajusta o valor ao que o banco cobrou e, se antecipada, move para esta fatura
      update.push({ ...p.match, amount: l.amount, invoiceMonth: /^antecipada/i.test(l.description) && invoiceMonth ? invoiceMonth : p.match.invoiceMonth });
      continue;
    }

    if (target.type === 'account') {
      if (existingIds.has(p.id)) continue;
      create.push({
        ...base(p.id), ...blankTx(), kind: l.kind === 'receita' ? 'receita' : 'despesa', env, date: l.date, amount: l.amount,
        totalAmount: l.amount, description: l.description, categoryId: p.categoryId, accountId: target.account.id,
        method: 'outro', notes: note, importBatch: batchId,
      });
      continue;
    }

    const card = target.card;
    if (l.kind === 'pagamento') {
      if (!p.invoiceMonth) continue;
      create.push({
        ...base(p.id), ...blankTx(), kind: 'pagamento_fatura', env, date: l.date, amount: l.amount, totalAmount: l.amount,
        description: `Fatura ${card.name}`, accountId: card.payAccountId, cardId: card.id, invoiceMonth: p.invoiceMonth,
        method: 'boleto', notes: note, importBatch: batchId,
      });
      continue;
    }

    if (l.installment && p.groupId && invoiceMonth && l.kind === 'compra') {
      const { k, n } = l.installment;
      const title = stripInstallment(l.description);
      const antecipada = /^antecipada/i.test(l.description);
      for (let i = k; i <= (antecipada ? k : n); i++) {
        const id = `${p.groupId}-${i}`;
        if (existingIds.has(id) || create.some((c) => c.id === id)) continue;
        create.push({
          ...base(id), ...blankTx(), kind: 'despesa', env, date: l.date, amount: l.amount, description: title,
          categoryId: p.categoryId, cardId: card.id, invoiceMonth: anticipated.get(id) ?? addMonthsYM(invoiceMonth, i - k), groupId: p.groupId,
          installment: i, installments: n, totalAmount: l.amount * n, method: 'credito',
          notes: i === k ? note : `${note} (parcela futura prevista)`, importBatch: batchId,
        });
      }
      continue;
    }

    if (existingIds.has(p.id)) continue;
    create.push({
      ...base(p.id), ...blankTx(), kind: l.kind === 'credito' ? 'estorno' : 'despesa', env, date: l.date, amount: l.amount,
      totalAmount: l.amount, description: l.description, categoryId: p.categoryId, cardId: card.id,
      invoiceMonth: p.invoiceMonth, method: 'credito', notes: note, importBatch: batchId,
    });
  }

  const targetId = target.type === 'card' ? target.card.id : target.account.id;
  return {
    create, update, rules: [...rules.values()],
    batch: { ...base(batchId), source: st.sourceLabel, fileName, targetId, invoiceMonth, created: create.length },
  };
}

/** Soma do que foi lido (compras + encargos − créditos), para conferir com o total do arquivo. */
export function statementSum(st: ParsedStatement): number {
  return st.lines.reduce((s, l) => s + (l.kind === 'compra' || l.kind === 'encargo' ? l.amount : l.kind === 'credito' ? -l.amount : 0), 0);
}

export type { CivilDate };
