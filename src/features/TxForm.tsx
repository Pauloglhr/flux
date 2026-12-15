import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Field, Segmented, Sheet, useToast } from '../ui/kit';
import { formatBRL, parseBRL, splitCents } from '../core/money';
import { addMonthsYM, monthLabel, type YearMonth } from '../core/dates';
import { invoiceMonthFor } from '../core/cards';
import { alive, matchesEnv, type Category, type Env, type PayMethod, type Transaction } from '../core/types';
import { cardPurchase, simpleTx, transfer } from '../core/ops';

type Kind = 'despesa' | 'receita' | 'transferencia';

export interface TxFormProps {
  open: boolean;
  onClose: () => void;
  editing?: Transaction | null;
  preset?: Partial<{ kind: Kind; projectId: string; accountId: string }>;
}

const METHODS: { value: PayMethod; label: string }[] = [
  { value: 'pix', label: 'Pix' }, { value: 'debito', label: 'Débito' }, { value: 'dinheiro', label: 'Dinheiro' },
  { value: 'boleto', label: 'Boleto' }, { value: 'transferencia', label: 'Transferência' }, { value: 'outro', label: 'Outro' },
];

/** Lista de categorias "Pai › Filha" filtrada por ambiente e tipo. */
export function categoryOptions(cats: Category[], env: Env | null, kind: 'despesa' | 'receita') {
  const live = alive(cats).filter((c) => !c.archived && c.kind === kind && (!env || c.env === env)).sort((a, b) => a.order - b.order);
  const parents = live.filter((c) => !c.parentId);
  const out: { id: string; label: string; env: Env }[] = [];
  for (const p of parents) {
    out.push({ id: p.id, label: p.name, env: p.env });
    for (const c of live.filter((x) => x.parentId === p.id)) out.push({ id: c.id, label: `${p.name} › ${c.name}`, env: c.env });
  }
  return out;
}

export function TxForm({ open, onClose, editing, preset }: TxFormProps) {
  const { data, save, remove, restore } = useStore();
  const { view, todayDate } = usePrefs();
  const toast = useToast();
  const isCardGroup = !!editing?.cardId && editing.kind === 'despesa';

  const [kind, setKind] = useState<Kind>('despesa');
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [source, setSource] = useState(''); // "acc:<id>" ou "card:<id>"
  const [toAccount, setToAccount] = useState('');
  const [date, setDate] = useState(todayDate);
  const [status, setStatus] = useState<'liquidado' | 'pendente'>('liquidado');
  const [method, setMethod] = useState<PayMethod>('pix');
  const [installments, setInstallments] = useState(1);
  const [firstInvoice, setFirstInvoice] = useState<YearMonth | ''>('');
  const [dueDate, setDueDate] = useState('');
  const [projectId, setProjectId] = useState('');
  const [notes, setNotes] = useState('');
  const [essential, setEssential] = useState<'auto' | 'sim' | 'nao'>('auto');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);

  const accounts = alive(data.accounts).filter((a) => !a.archived);
  const cards = alive(data.cards).filter((c) => !c.archived);
  const viewAccounts = accounts.filter((a) => matchesEnv(a.env, view));
  const viewCards = cards.filter((c) => matchesEnv(c.env, view));

  useEffect(() => {
    if (!open) return;
    const e = editing;
    setKind(e ? (e.kind === 'transferencia' ? 'transferencia' : e.kind === 'receita' ? 'receita' : 'despesa') : preset?.kind ?? 'despesa');
    setAmount(e ? formatBRL(isCardGroup ? e.totalAmount : e.amount).replace('R$ ', '') : '');
    setDesc(e?.description ?? '');
    setCategoryId(e?.categoryId ?? '');
    setSource(e ? (e.cardId ? `card:${e.cardId}` : e.accountId ? `acc:${e.accountId}` : '') : preset?.accountId ? `acc:${preset.accountId}` : viewAccounts[0] ? `acc:${viewAccounts[0].id}` : '');
    setToAccount(e?.toAccountId ?? '');
    setDate(e?.date ?? todayDate);
    setStatus(e?.status === 'pendente' ? 'pendente' : 'liquidado');
    setMethod(e?.method && e.method !== 'credito' ? e.method : 'pix');
    setInstallments(e?.installments ?? 1);
    setFirstInvoice('');
    setDueDate(e?.dueDate ?? '');
    setProjectId(e?.projectId ?? preset?.projectId ?? '');
    setNotes(e?.notes ?? '');
    setEssential(e?.essential == null ? 'auto' : e.essential ? 'sim' : 'nao');
    setMore(!!(e?.notes || e?.dueDate || e?.projectId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  const card = source.startsWith('card:') ? cards.find((c) => `card:${c.id}` === source) ?? null : null;
  const account = source.startsWith('acc:') ? accounts.find((a) => `acc:${a.id}` === source) ?? null : null;
  const env: Env | null = card?.env ?? account?.env ?? (view !== 'consolidado' ? view : null);
  const cats = useMemo(() => categoryOptions(data.categories, env, kind === 'receita' ? 'receita' : 'despesa'), [data.categories, env, kind]);
  const cents = parseBRL(amount);
  const autoInvoice = card ? invoiceMonthFor(card, date) : null;
  const projects = alive(data.projects).filter((p) => p.status !== 'cancelado');

  const preview = card && cents && cents > 0 && installments > 1 ? splitCents(cents, installments) : null;

  async function submit() {
    if (!cents || cents <= 0) return toast({ text: 'Informe um valor maior que zero.', tone: 'erro' });
    setBusy(true);
    try {
      if (kind === 'transferencia') {
        const from = accounts.find((a) => `acc:${a.id}` === source);
        if (!from || !toAccount || toAccount === from.id) throw new Error('Escolha contas de origem e destino diferentes.');
        const rec = transfer({ id: editing?.id, fromAccountId: from.id, toAccountId: toAccount, fromEnv: from.env, date, amount: cents, description: desc });
        await save('transactions', [editing ? { ...editing, ...rec, id: editing.id, createdAt: editing.createdAt } : rec]);
      } else if (isCardGroup && editing) {
        // compra no cartão já lançada: descrição, categoria e observações valem para todas as parcelas
        const group = alive(data.transactions).filter((t) => t.groupId === editing.groupId);
        await save('transactions', group.map((t) => ({ ...t, description: desc, categoryId: categoryId || null, notes })));
      } else if (card && kind === 'despesa') {
        if (!categoryId) throw new Error('Escolha uma categoria.');
        const recs = cardPurchase({ card, date, total: cents, installments, description: desc || 'Compra', categoryId, firstInvoice: firstInvoice || undefined, notes });
        if (essential !== 'auto') recs.forEach((r) => (r.essential = essential === 'sim'));
        await save('transactions', recs);
      } else {
        if (!account) throw new Error('Escolha a conta.');
        if (!categoryId) throw new Error('Escolha uma categoria.');
        const rec = simpleTx({
          id: editing?.id, kind: kind === 'receita' ? 'receita' : 'despesa', env: account.env, date, amount: cents,
          description: desc || (kind === 'receita' ? 'Receita' : 'Despesa'), categoryId, accountId: account.id, status,
          dueDate: status === 'pendente' ? dueDate || date : dueDate || null, method, projectId: projectId || null, notes,
          essential: essential === 'auto' ? null : essential === 'sim',
        });
        await save('transactions', [editing ? { ...rec, createdAt: editing.createdAt } : rec]);
      }
      toast({ text: editing ? 'Lançamento atualizado' : 'Lançamento salvo' });
      onClose();
    } catch (e) {
      toast({ text: (e as Error).message, tone: 'erro' });
    } finally { setBusy(false); }
  }

  async function del() {
    if (!editing) return;
    const ids = editing.groupId ? alive(data.transactions).filter((t) => t.groupId === editing.groupId).map((t) => t.id) : [editing.id];
    try {
      await remove('transactions', ids);
      onClose();
      toast({ text: ids.length > 1 ? `${ids.length} parcelas excluídas` : 'Lançamento excluído', action: { label: 'Desfazer', run: () => void restore('transactions', ids) } });
    } catch (e) { toast({ text: (e as Error).message, tone: 'erro' }); }
  }

  const title = editing ? 'Editar lançamento' : 'Novo lançamento';
  const sources = kind === 'despesa' && !editing?.accountId ? [...(view === 'consolidado' ? accounts : viewAccounts).map((a) => ({ v: `acc:${a.id}`, l: `${a.name} · conta` })), ...(view === 'consolidado' ? cards : viewCards).map((c) => ({ v: `card:${c.id}`, l: `${c.name} · crédito` }))]
    : (view === 'consolidado' ? accounts : viewAccounts).map((a) => ({ v: `acc:${a.id}`, l: a.name }));
  const lockedKind = !!editing;

  return (
    <Sheet open={open} onClose={onClose} title={title}
      footer={<>
        {editing && <button className="btn danger" onClick={del} disabled={busy}>Excluir</button>}
        <button className="btn ghost" onClick={onClose}>Cancelar</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
      </>}>
      {!lockedKind && (
        <Segmented label="Tipo de lançamento" value={kind} onChange={(k) => { setKind(k); setCategoryId(''); if (k !== 'despesa' && card) setSource(viewAccounts[0] ? `acc:${viewAccounts[0].id}` : ''); }}
          options={[{ value: 'despesa', label: 'Despesa' }, { value: 'receita', label: 'Receita' }, { value: 'transferencia', label: 'Transferência' }]} />
      )}

      <div className={`amount-in ${kind}`}>
        <span aria-hidden>R$</span>
        <input aria-label="Valor" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={isCardGroup} autoComplete="off" />
      </div>
      {isCardGroup && <p className="hint">Compra parcelada: para mudar valor ou parcelas, exclua e lance de novo.</p>}

      <Field label="Descrição">{(id) => <input id={id} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={kind === 'receita' ? 'Ex.: parcela do site' : 'Ex.: iFood, mercado…'} autoComplete="off" />}</Field>

      {accounts.length === 0 ? (
        <p className="hint warn-box">Cadastre uma conta em <b>Contas e cartões</b> antes do primeiro lançamento.</p>
      ) : kind === 'transferencia' ? (
        <div className="row2">
          <Field label="De">{(id) => <select id={id} value={source} onChange={(e) => setSource(e.target.value)}>{accounts.map((a) => <option key={a.id} value={`acc:${a.id}`}>{a.name}</option>)}</select>}</Field>
          <Field label="Para">{(id) => <select id={id} value={toAccount} onChange={(e) => setToAccount(e.target.value)}><option value="">Escolha…</option>{accounts.filter((a) => `acc:${a.id}` !== source).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
        </div>
      ) : (
        <>
          <div className="row2">
            <Field label={kind === 'receita' ? 'Recebido em' : 'Pago com'}>{(id) =>
              <select id={id} value={source} onChange={(e) => { setSource(e.target.value); setCategoryId(''); }} disabled={isCardGroup}>
                {sources.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
              </select>}
            </Field>
            <Field label="Categoria">{(id) =>
              <select id={id} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Escolha…</option>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>}
            </Field>
          </div>
          {env && view === 'consolidado' && <p className="hint">Ambiente: <b>{env === 'pessoal' ? 'Pessoal' : 'Profissional'}</b> (definido pela {card ? 'conta do cartão' : 'conta'})</p>}
        </>
      )}

      <div className="row2">
        <Field label={card ? 'Data da compra' : 'Data'}>{(id) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        {card && kind === 'despesa' && !isCardGroup ? (
          <Field label="Parcelas">{(id) => <select id={id} value={installments} onChange={(e) => setInstallments(Number(e.target.value))}>{Array.from({ length: 24 }, (_, i) => <option key={i + 1} value={i + 1}>{i === 0 ? 'À vista' : `${i + 1}x`}</option>)}</select>}</Field>
        ) : kind !== 'transferencia' && !card ? (
          <Field label="Situação">{(id) => <select id={id} value={status} onChange={(e) => setStatus(e.target.value as 'liquidado' | 'pendente')}><option value="liquidado">{kind === 'receita' ? 'Recebido' : 'Pago'}</option><option value="pendente">{kind === 'receita' ? 'A receber' : 'A pagar'}</option></select>}</Field>
        ) : <div />}
      </div>

      {card && !isCardGroup && autoInvoice && (
        <p className="hint">
          {preview ? <>{installments}x de {formatBRL(preview[preview.length - 1])}{preview[0] !== preview[preview.length - 1] && ` (1ª de ${formatBRL(preview[0])})`} · </> : null}
          Fatura de <b>{monthLabel(firstInvoice || autoInvoice)}</b>
        </p>
      )}

      {kind !== 'transferencia' && !isCardGroup && (
        <button type="button" className="more-toggle" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          Mais opções <ChevronDown size={16} style={{ transform: more ? 'rotate(180deg)' : undefined }} />
        </button>
      )}
      {more && kind !== 'transferencia' && (
        <div className="more">
          {card && autoInvoice && !isCardGroup && (
            <Field label="Fatura da 1ª parcela" hint="Ajuste se o banco considerou outro ciclo (ex.: compra no dia do fechamento).">{(id) =>
              <select id={id} value={firstInvoice || autoInvoice} onChange={(e) => setFirstInvoice(e.target.value)}>
                {[-1, 0, 1, 2].map((n) => { const m = addMonthsYM(autoInvoice, n); return <option key={m} value={m}>{monthLabel(m)}</option>; })}
              </select>}
            </Field>
          )}
          {!card && (
            <div className="row2">
              <Field label="Forma de pagamento">{(id) => <select id={id} value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>}</Field>
              <Field label="Vencimento">{(id) => <input id={id} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />}</Field>
            </div>
          )}
          {kind === 'receita' && projects.length > 0 && (
            <Field label="Projeto">{(id) => <select id={id} value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">Nenhum</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.client} · {p.name}</option>)}</select>}</Field>
          )}
          {kind === 'despesa' && (
            <Field label="Essencial?">{(id) => <select id={id} value={essential} onChange={(e) => setEssential(e.target.value as typeof essential)}><option value="auto">Igual à categoria</option><option value="sim">Sim</option><option value="nao">Não</option></select>}</Field>
          )}
          <Field label="Observações">{(id) => <textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        </div>
      )}
      {isCardGroup && <Field label="Observações">{(id) => <textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>}
    </Sheet>
  );
}
