/**
 * Leitores por instituição. Cada um recebe linhas de texto (PDF) ou o conteúdo bruto (CSV/OFX)
 * e devolve um ParsedStatement padronizado. Nenhum leitor grava nada.
 *
 * Validados com arquivos reais do titular (dez/2026):
 *   - Nubank: PDF de fatura fechada e CSV exportado do app
 *   - Banco do Brasil (Ourocard): PDF de fatura
 * OFX: leitor genérico pelo padrão OFX 1.x/2.x, ainda sem arquivo real de teste.
 */
import { make, ym, type CivilDate } from '../core/dates';
import type { Cents } from '../core/money';
import { MONTHS_PT, fullText, inferYear, installmentOf, money } from './text';
import { ImportError, type LineKind, type ParsedLine, type ParsedStatement, type TextLine } from './types';

const ENCARGO = /\b(iof|juros|encargo|multa|tarifa|anuidade|mora)\b/i;

function line(date: CivilDate, description: string, signed: Cents, kind: LineKind, raw: string, dateIsPurchase = true, bankId: string | null = null): ParsedLine {
  const inst = installmentOf(description);
  return {
    date, description: description.replace(/\s+/g, ' ').trim(), amount: Math.abs(signed), kind,
    installment: inst, dateIsPurchase: dateIsPurchase && !(inst && inst.k > 1) && !/^antecipada/i.test(description),
    bankId, raw,
  };
}

/** Classifica um lançamento de cartão pelo sinal e pela descrição. */
function cardKind(signed: Cents, desc: string, inPaymentSection = false): LineKind {
  if (signed < 0) return inPaymentSection || /^(pagamento|pgto)\b/i.test(desc) ? 'pagamento' : 'credito';
  return ENCARGO.test(desc) ? 'encargo' : 'compra';
}

const sumLines = (ls: ParsedLine[]) => ls.reduce((s, l) => s + (l.kind === 'compra' || l.kind === 'encargo' ? l.amount : l.kind === 'credito' ? -l.amount : 0), 0);

/* ================================================================ Nubank PDF */

export function isNubankPdf(lines: TextLine[]): boolean {
  const t = fullText(lines);
  return /Nu Pagamentos S\.A\./i.test(t) || (/TRANSAÇÕES\s+DE\s+\d{2}\s+[A-Z]{3}/.test(t) && /nubank/i.test(t));
}

export function parseNubankPdf(lines: TextLine[]): ParsedStatement {
  const t = fullText(lines);
  const warnings: string[] = [];
  const due = t.match(/FATURA\s+(\d{2})\s+([A-Z]{3})\s+(\d{4})/) ?? t.match(/vencimento:\s*(\d{2})\s+([A-Z]{3})\s+(\d{4})/i);
  if (!due) throw new ImportError('Não encontrei a data de vencimento na fatura do Nubank.');
  const dueDate = make(Number(due[3]), MONTHS_PT[due[2].toUpperCase()], Number(due[1]));
  const per = t.match(/TRANSAÇÕES\s+DE\s+(\d{2})\s+([A-Z]{3})\s+A\s+(\d{2})\s+([A-Z]{3})/);
  const closingDate = per ? inferYear(Number(per[3]), MONTHS_PT[per[4]], dueDate) : null;
  const ref = closingDate ?? dueDate;

  const compras = t.match(/Total de compras de todos os cart[õo]es[^\n]*?R\$\s*([\d.]+,\d{2})/i);
  const outros = t.match(/Outros lançamentos\s+([−-]?R\$\s*[\d.]+,\d{2})/i);
  const declaredTotal = compras ? (money(compras[1]) ?? 0) + (outros ? money(outros[1]) ?? 0 : 0) : null;

  const out: ParsedLine[] = [];
  const last4s: string[] = [];
  let inTx = false, inPayments = false;
  for (const l of lines) {
    if (/^TRANSAÇÕES/.test(l.cells[0] ?? '')) { inTx = true; continue; }
    if (!inTx) continue;
    if (l.cells[0] === 'Pagamentos') { inPayments = true; continue; }
    const d = (l.cells[0] ?? '').match(/^(\d{2})\s+([A-Z]{3})$/);
    const amount = money(l.cells[l.cells.length - 1] ?? '');
    if (!d || amount === null || l.cells.length < 3) continue;
    const mid = l.cells.slice(1, -1);
    const card = mid[0]?.match(/^[•*]{2,}\s*(\d{4})$/);
    if (card) last4s.push(card[1]);
    const desc = (card ? mid.slice(1) : mid).join(' ');
    const date = inferYear(Number(d[1]), MONTHS_PT[d[2]], ref);
    out.push(line(date, desc, amount, cardKind(amount, desc, inPayments), l.text));
  }
  if (!out.length) throw new ImportError('A fatura do Nubank não tem lançamentos legíveis. O layout pode ter mudado.');
  const last4 = mostCommon(last4s);
  if (declaredTotal !== null && sumLines(out) !== declaredTotal) warnings.push('A soma dos lançamentos lidos não bate com o total de compras da fatura.');
  return {
    source: 'nubank-pdf', sourceLabel: 'Fatura Nubank (PDF)', institution: 'Nubank', type: 'fatura',
    last4, dueDate, closingDate, invoiceMonth: ym(dueDate), declaredTotal, lines: out, warnings,
  };
}

/* ================================================================ Banco do Brasil PDF */

export function isBBPdf(lines: TextLine[]): boolean {
  const t = fullText(lines);
  return /OUROCARD/i.test(t) || (/Lançamentos nesta fatura/i.test(t) && /bb\.com\.br/i.test(t));
}

export function parseBBPdf(lines: TextLine[]): ParsedStatement {
  const t = fullText(lines);
  const warnings: string[] = [];
  const toISO = (s: string) => { const [d, m, y] = s.split('/').map(Number); return make(y, m, d); };
  const closingM = t.match(/Fatura fechada em\s+(\d{2}\/\d{2}\/\d{4})/i);
  const closingDate = closingM ? toISO(closingM[1]) : null;
  // vencimento: primeira data completa da 1ª página posterior ao fechamento (até 25 dias depois)
  let dueDate: CivilDate | null = null;
  for (const l of lines.filter((x) => x.page === 1)) {
    for (const m of l.text.matchAll(/\b(\d{2}\/\d{2}\/\d{4})\b/g)) {
      const iso = toISO(m[1]);
      if (!dueDate && (!closingDate || (iso > closingDate && daysBetween(closingDate, iso) <= 25))) dueDate = iso;
    }
  }
  if (!dueDate) throw new ImportError('Não encontrei a data de vencimento na fatura do BB.');
  const ref = closingDate ?? dueDate;
  const last4 = t.match(/Final\s+(\d{4})/i)?.[1] ?? t.match(/Cart[ãa]o\s+(\d{4})/i)?.[1] ?? null;

  const pick = (re: RegExp) => { const m = t.match(re); return m ? money(m[1]) ?? 0 : 0; };
  const hasResumo = /Compras nacionais/i.test(t);
  const declaredTotal = hasResumo
    ? pick(/Compras nacionais\s+(R\$\s*-?[\d.]+,\d{2})/i) + pick(/Compras internacionais\s+(R\$\s*-?[\d.]+,\d{2})/i) + pick(/Tarifas, encargos e multas\s+(R\$\s*-?[\d.]+,\d{2})/i)
    : null;

  const out: ParsedLine[] = [];
  let inTx = false, section = '';
  for (const l of lines) {
    if (/Lançamentos nesta fatura/i.test(l.text)) { inTx = true; continue; }
    if (!inTx) continue;
    if (/^Total da Fatura/i.test(l.text)) { inTx = false; continue; }
    if (l.cells.length === 1 && !/\d/.test(l.cells[0])) { section = l.cells[0]; continue; }
    const d = (l.cells[0] ?? '').match(/^(\d{2})\/(\d{2})$/);
    const amount = money(l.cells[l.cells.length - 1] ?? '');
    if (!d || amount === null) continue;
    let mid = l.cells.slice(1, -1);
    if (mid.length > 1 && /^[A-Z]{2}$/.test(mid[mid.length - 1])) mid = mid.slice(0, -1); // coluna País
    const desc = mid.join(' ');
    const date = inferYear(Number(d[1]), Number(d[2]), ref);
    out.push(line(date, desc, amount, cardKind(amount, desc, /pagamento/i.test(section) && /pgto|pagamento/i.test(desc)), l.text));
  }
  if (!out.length) throw new ImportError('A fatura do BB não tem lançamentos legíveis. O layout pode ter mudado.');
  if (declaredTotal !== null && sumLines(out) !== declaredTotal) warnings.push('A soma dos lançamentos lidos não bate com o resumo da fatura (compras + tarifas).');
  return {
    source: 'bb-pdf', sourceLabel: 'Fatura Banco do Brasil (PDF)', institution: 'Banco do Brasil', type: 'fatura',
    last4, dueDate, closingDate, invoiceMonth: ym(dueDate), declaredTotal, lines: out, warnings,
  };
}

/* ================================================================ Nubank CSV */

export function isNubankCsv(content: string): boolean {
  return /^﻿?date,title,amount\s*$/im.test(content.split(/\r?\n/)[0] ?? '');
}

export function parseCsvRow(row: string): string[] {
  const cells: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === '"') { if (q && row[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === ',' && !q) { cells.push(cur); cur = ''; }
    else cur += c;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

export function parseNubankCsv(content: string): ParsedStatement {
  const rows = content.replace(/^﻿/, '').split(/\r?\n/).filter((r) => r.trim());
  const out: ParsedLine[] = [];
  const warnings: string[] = [];
  for (const r of rows.slice(1)) {
    const [date, title, amt] = parseCsvRow(r);
    // o Nubank já exportou valores com ponto ("12.50") e com vírgula ("12,50"): aceitamos os dois
    const v = money(amt ?? '') ?? (/^-?\s*\d+(\.\d{1,2})?$/.test((amt ?? '').trim()) ? Math.round(parseFloat((amt ?? '').replace(/\s/g, '')) * 100) : null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || v === null || !title) { warnings.push(`Linha ignorada: ${r.slice(0, 60)}`); continue; }
    const kind: LineKind = v < 0 ? (/pagamento recebido|^pagamento/i.test(title) ? 'pagamento' : 'credito') : ENCARGO.test(title) ? 'encargo' : 'compra';
    out.push(line(date, title, v, kind, r));
  }
  if (!out.length) throw new ImportError('O CSV não tem lançamentos.', 'vazio');
  return {
    source: 'nubank-csv', sourceLabel: 'Fatura Nubank (CSV)', institution: 'Nubank', type: 'fatura-aberta',
    last4: null, dueDate: null, closingDate: null, invoiceMonth: null, declaredTotal: null, lines: out, warnings,
  };
}

/* ================================================================ OFX genérico */

const BANK_CODES: Record<string, string> = { '001': 'Banco do Brasil', '260': 'Nubank', '341': 'Itaú', '323': 'Mercado Pago', '077': 'Inter', '336': 'C6 Bank', '237': 'Bradesco', '104': 'Caixa', '033': 'Santander' };

export function isOfx(content: string): boolean {
  return /OFXHEADER|<OFX>/i.test(content.slice(0, 2000));
}

export function parseOfx(content: string): ParsedStatement {
  const tag = (block: string, name: string) => block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i'))?.[1]?.trim() ?? null;
  const isCard = /<CCSTMTRS>/i.test(content);
  const bankId = tag(content, 'BANKID');
  const org = tag(content, 'ORG');
  const institution = (bankId && BANK_CODES[bankId.padStart(3, '0').slice(-3)]) || org || 'Banco';
  const acct = tag(content, 'ACCTID');
  const blocks = content.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>/i)[0]);
  const out: ParsedLine[] = [];
  for (const b of blocks) {
    const dt = tag(b, 'DTPOSTED');
    const amtRaw = tag(b, 'TRNAMT');
    if (!dt || !amtRaw) continue;
    const date = make(Number(dt.slice(0, 4)), Number(dt.slice(4, 6)), Number(dt.slice(6, 8)));
    const v = Math.round(parseFloat(amtRaw.replace(',', '.')) * 100);
    if (!Number.isFinite(v) || v === 0) continue;
    const name = tag(b, 'NAME') ?? '';
    const memo = tag(b, 'MEMO') ?? '';
    const desc = [name, memo && memo !== name ? memo : ''].filter(Boolean).join(' · ') || 'Sem descrição';
    const fitid = tag(b, 'FITID');
    const kind: LineKind = isCard
      ? (v > 0 ? (/pagamento|pgto/i.test(desc) ? 'pagamento' : 'credito') : ENCARGO.test(desc) ? 'encargo' : 'compra')
      : (v > 0 ? 'receita' : 'despesa');
    out.push(line(date, desc, v, kind, b.slice(0, 200), true, fitid ? `${acct ?? ''}:${fitid}` : null));
  }
  if (!out.length) throw new ImportError('O arquivo OFX não tem lançamentos.', 'vazio');
  return {
    source: 'ofx', sourceLabel: isCard ? 'Fatura (OFX)' : 'Extrato (OFX)', institution,
    type: isCard ? 'fatura-aberta' : 'extrato', last4: acct ? acct.replace(/\D/g, '').slice(-4) || null : null,
    dueDate: null, closingDate: null, invoiceMonth: null, declaredTotal: null, lines: out, warnings: [],
  };
}

/* ================================================================ util */

function mostCommon(list: string[]): string | null {
  const c = new Map<string, number>();
  list.forEach((x) => c.set(x, (c.get(x) ?? 0) + 1));
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function daysBetween(a: CivilDate, b: CivilDate): number {
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

export function parsePdfLines(lines: TextLine[]): ParsedStatement {
  if (!lines.length) throw new ImportError('O PDF não tem texto. Se for uma foto ou digitalização, não dá para ler automaticamente.', 'escaneado');
  if (isNubankPdf(lines)) return parseNubankPdf(lines);
  if (isBBPdf(lines)) return parseBBPdf(lines);
  throw new ImportError('Ainda não reconheço faturas deste banco em PDF. Hoje leio Nubank e Banco do Brasil (Ourocard).');
}

export function parseTextFile(name: string, content: string): ParsedStatement {
  if (isOfx(content) || /\.ofx$/i.test(name)) return parseOfx(content);
  if (isNubankCsv(content)) return parseNubankCsv(content);
  if (/\.csv$/i.test(name)) {
    const header = content.split(/\r?\n/)[0]?.slice(0, 80);
    throw new ImportError(`Não reconheço este CSV (cabeçalho: "${header}"). Hoje leio o CSV de fatura do Nubank.`);
  }
  throw new ImportError('Formato não suportado. Use PDF, CSV ou OFX.');
}
