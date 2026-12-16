import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileUp, Pencil, Plus } from 'lucide-react';
import { ImportSheet } from './Import';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Bar, Empty, Field, Initials, Money, Panel, Sheet, useAction } from '../ui/kit';
import { go } from '../ui/router';
import { accountBalance } from '../core/metrics';
import { currentInvoiceMonth, invoiceMonths, invoiceSummary, limitAvailable, limitUsed } from '../core/cards';
import { addMonthsYM, formatBR, monthLabel } from '../core/dates';
import { formatBRL, parseBRL } from '../core/money';
import { base, invoicePayment } from '../core/ops';
import { alive, matchesEnv, type Account, type AccountKind, type Card, type Env, type Transaction } from '../core/types';
import { TxRow } from './Transactions';

const INSTITUTIONS: Record<string, string> = { Nubank: '#8A05BE', 'Itaú': '#EC7000', 'Banco do Brasil': '#F2C500', 'Mercado Pago': '#00B1EA', Inter: '#FF7A00', 'C6 Bank': '#242424', Bradesco: '#CC092F', Caixa: '#0070AF', Santander: '#EC0000' };
const envLabel = (e: Env) => (e === 'pessoal' ? 'Pessoal' : 'Profissional');

export function Accounts({ params, onEdit }: { params: URLSearchParams; onEdit: (t: Transaction) => void }) {
  const { data } = useStore();
  const { view } = usePrefs();
  const [accForm, setAccForm] = useState<Account | 'new' | null>(params.get('nova') === 'conta' ? 'new' : null);
  const [cardForm, setCardForm] = useState<Card | 'new' | null>(params.get('nova') === 'cartao' ? 'new' : null);
  const accounts = alive(data.accounts).filter((a) => !a.archived && matchesEnv(a.env, view));
  const cards = alive(data.cards).filter((c) => !c.archived && matchesEnv(c.env, view));
  const [cardId, setCardId] = useState(params.get('cartao') ?? cards[0]?.id ?? '');
  useEffect(() => { if (!cards.find((c) => c.id === cardId) && cards[0]) setCardId(cards[0].id); }, [cards, cardId]);
  const selected = cards.find((c) => c.id === cardId);

  return (
    <div className="page-cols">
      <div className="col-main">
        <Panel title="Contas" action={<button className="btn small" onClick={() => setAccForm('new')}><Plus size={16} aria-hidden /> Conta</button>}>
          {accounts.length === 0 ? <Empty title="Nenhuma conta" text="Cadastre suas contas com o saldo de hoje." /> : (
            <ul className="acc-list">
              {accounts.map((a) => (
                <li key={a.id}>
                  <button className="acc" onClick={() => go('transacoes', { conta: a.id })}>
                    <Initials name={a.institution || a.name} color={a.color} />
                    <span className="acc-info"><strong>{a.name}</strong><span className="muted small">{a.institution} · {envLabel(a.env)}</span></span>
                    <Money value={accountBalance(a, data.transactions)} className="acc-v" />
                  </button>
                  <button className="icon-btn" aria-label={`Editar ${a.name}`} onClick={() => setAccForm(a)}><Pencil size={15} /></button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Cartões de crédito" action={<button className="btn small" onClick={() => setCardForm('new')}><Plus size={16} aria-hidden /> Cartão</button>}>
          {cards.length === 0 ? <Empty title="Nenhum cartão" text="Com o cartão cadastrado, o Flux separa cada compra na fatura certa." /> : (
            <ul className="acc-list">
              {cards.map((c) => {
                const used = limitUsed(c, data.transactions);
                return (
                  <li key={c.id} className={c.id === cardId ? 'sel' : ''}>
                    <button className="acc" onClick={() => setCardId(c.id)} aria-pressed={c.id === cardId}>
                      <Initials name={c.institution || c.name} color={c.color} />
                      <span className="acc-info"><strong>{c.name}{c.last4 && <span className="muted"> •••• {c.last4}</span>}</strong>
                        <Bar value={used} max={c.limit} tone="ink" label="Limite usado" /></span>
                      <span className="acc-v small"><span className="muted">disp.</span> <Money value={limitAvailable(c, data.transactions)} /></span>
                    </button>
                    <button className="icon-btn" aria-label={`Editar ${c.name}`} onClick={() => setCardForm(c)}><Pencil size={15} /></button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      <aside className="col-side">
        {selected && <InvoicePanel card={selected} onEdit={onEdit} />}
      </aside>

      <AccountForm open={!!accForm} account={accForm === 'new' ? null : accForm} onClose={() => setAccForm(null)} />
      <CardForm open={!!cardForm} card={cardForm === 'new' ? null : cardForm} onClose={() => setCardForm(null)} />
    </div>
  );
}

function InvoicePanel({ card, onEdit }: { card: Card; onEdit: (t: Transaction) => void }) {
  const { data } = useStore();
  const { todayDate } = usePrefs();
  const current = currentInvoiceMonth(card, todayDate, data.transactions);
  const [month, setMonth] = useState(current);
  useEffect(() => setMonth(current), [card.id, current]);
  const inv = invoiceSummary(card, month, data.transactions);
  const [pay, setPay] = useState(false);
  const [imp, setImp] = useState(false);
  const months = invoiceMonths(card.id, data.transactions);
  const future = months.filter((m) => m > month);
  const futureTotal = future.reduce((s, m) => s + invoiceSummary(card, m, data.transactions).open, 0);

  return (
    <Panel title={`Fatura · ${card.name}`}>
      <div className="inv-nav">
        <button className="icon-btn" aria-label="Fatura anterior" onClick={() => setMonth(addMonthsYM(month, -1))}><ChevronLeft size={18} /></button>
        <strong>{monthLabel(month)}{month === current && <span className="chip-s">atual</span>}</strong>
        <button className="icon-btn" aria-label="Próxima fatura" onClick={() => setMonth(addMonthsYM(month, 1))}><ChevronRight size={18} /></button>
      </div>
      <div className="inv-sum">
        <div><span className="muted small">Em aberto</span><Money value={inv.open} className="big" /></div>
        <div className="inv-meta small">
          <span>Fecha {formatBR(inv.closing)}</span><span>Vence {formatBR(inv.due)}</span>
          <span>Total <Money value={inv.total} /></span>
          {inv.credits > 0 && <span>Estornos <Money value={inv.credits} /></span>}
          {inv.paid > 0 && <span>Pago <Money value={inv.paid} /></span>}
        </div>
      </div>
      <div className="btn-row">
        {inv.open > 0 && <button className="btn primary" onClick={() => setPay(true)}>Registrar pagamento</button>}
        <button className="btn ghost" onClick={() => setImp(true)}><FileUp size={16} aria-hidden /> Importar fatura</button>
      </div>
      <ImportSheet open={imp} onClose={() => setImp(false)} presetCardId={card.id} />
      {inv.items.length === 0 && inv.payments.length === 0 ? <Empty title="Fatura sem lançamentos" /> : (
        <ul className="tx-list">
          {[...inv.items, ...inv.payments].sort((a, b) => b.date.localeCompare(a.date)).map((t) => (
            <InstallmentRow key={t.id} t={t} onClick={() => onEdit(t)} />
          ))}
        </ul>
      )}
      {futureTotal > 0 && <p className="muted small">Parcelas futuras em {future.length} fatura(s): <Money value={futureTotal} /></p>}
      <PayInvoice open={pay} onClose={() => setPay(false)} card={card} month={month} open_={inv.open} />
    </Panel>
  );
}

function InstallmentRow({ t, onClick }: { t: Transaction; onClick: () => void }) {
  // na fatura, mostra o valor da parcela (não o total da compra)
  const shown = { ...t, totalAmount: t.amount, installments: 1, groupId: null, description: t.installments > 1 ? `${t.description} (${t.installment}/${t.installments})` : t.description };
  return <TxRow t={shown} onClick={onClick} showDate />;
}

function PayInvoice({ open, onClose, card, month, open_ }: { open: boolean; onClose: () => void; card: Card; month: string; open_: number }) {
  const { data, save } = useStore();
  const { todayDate } = usePrefs();
  const run = useAction();
  const [amount, setAmount] = useState('');
  const [acc, setAcc] = useState(card.payAccountId);
  const [date, setDate] = useState(todayDate);
  useEffect(() => { if (open) { setAmount(formatBRL(open_).replace('R$ ', '')); setAcc(card.payAccountId); setDate(todayDate); } }, [open, open_, card, todayDate]);
  const accounts = alive(data.accounts).filter((a) => !a.archived);
  const submit = () => run(async () => {
    const cents = parseBRL(amount);
    if (!cents || cents <= 0) throw new Error('Informe o valor pago.');
    if (!acc) throw new Error('Escolha a conta pagadora.');
    await save('transactions', [invoicePayment({ card, accountId: acc, invoiceMonth: month, date, amount: cents })]);
    onClose();
  }, 'Pagamento registrado');
  return (
    <Sheet open={open} onClose={onClose} title={`Pagar fatura de ${monthLabel(month)}`}
      footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Registrar</button></>}>
      <p className="hint">O pagamento reduz o saldo da conta e a fatura. Ele não é uma nova despesa: as compras já foram contadas.</p>
      <div className="amount-in"><span aria-hidden>R$</span><input aria-label="Valor pago" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="row2">
        <Field label="Conta">{(id) => <select id={id} value={acc} onChange={(e) => setAcc(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
        <Field label="Data">{(id) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
      </div>
    </Sheet>
  );
}

function AccountForm({ open, onClose, account }: { open: boolean; onClose: () => void; account: Account | null }) {
  const { save } = useStore();
  const { todayDate, view } = usePrefs();
  const run = useAction();
  const [f, setF] = useState({ name: '', institution: 'Nubank', env: 'pessoal' as Env, kind: 'corrente' as AccountKind, opening: '', openingDate: todayDate, color: INSTITUTIONS.Nubank });
  useEffect(() => {
    if (!open) return;
    setF(account
      ? { name: account.name, institution: account.institution, env: account.env, kind: account.kind, opening: formatBRL(account.openingBalance).replace('R$ ', ''), openingDate: account.openingDate, color: account.color }
      : { name: '', institution: 'Nubank', env: view === 'profissional' ? 'profissional' : 'pessoal', kind: 'corrente', opening: '', openingDate: todayDate, color: INSTITUTIONS.Nubank });
  }, [open, account, todayDate, view]);
  const submit = () => run(async () => {
    const opening = f.opening.trim() ? parseBRL(f.opening) : 0;
    if (opening === null) throw new Error('Saldo inicial inválido.');
    const name = f.name.trim() || f.institution;
    const rec: Account = { ...(account ?? base()), name, institution: f.institution, env: f.env, kind: f.kind, color: f.color, openingBalance: opening, openingDate: f.openingDate, archived: account?.archived ?? false };
    await save('accounts', [rec]);
    onClose();
  }, account ? 'Conta atualizada' : 'Conta criada');
  const archive = () => run(async () => { await save('accounts', [{ ...account!, archived: true }]); onClose(); }, 'Conta arquivada');
  return (
    <Sheet open={open} onClose={onClose} title={account ? 'Editar conta' : 'Nova conta'}
      footer={<>{account && <button className="btn ghost" onClick={archive}>Arquivar</button>}<button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      <div className="row2">
        <Field label="Instituição">{(id) => <select id={id} value={f.institution} onChange={(e) => setF({ ...f, institution: e.target.value, color: INSTITUTIONS[e.target.value] ?? f.color })}>{[...Object.keys(INSTITUTIONS), 'Outra'].map((i) => <option key={i}>{i}</option>)}</select>}</Field>
        <Field label="Apelido">{(id) => <input id={id} value={f.name} placeholder={f.institution} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
      </div>
      <div className="row2">
        <Field label="Ambiente">{(id) => <select id={id} value={f.env} onChange={(e) => setF({ ...f, env: e.target.value as Env })}><option value="pessoal">Pessoal</option><option value="profissional">Profissional</option></select>}</Field>
        <Field label="Tipo">{(id) => <select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AccountKind })}><option value="corrente">Conta corrente</option><option value="pagamento">Conta de pagamento</option><option value="poupanca">Poupança</option><option value="carteira">Dinheiro</option></select>}</Field>
      </div>
      <div className="row2">
        <Field label="Saldo inicial" hint="Não conta como receita.">{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={f.opening} onChange={(e) => setF({ ...f, opening: e.target.value })} />}</Field>
        <Field label="Saldo em">{(id) => <input id={id} type="date" value={f.openingDate} onChange={(e) => setF({ ...f, openingDate: e.target.value })} />}</Field>
      </div>
      <Field label="Cor">{(id) => <input id={id} type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} />}</Field>
    </Sheet>
  );
}

function CardForm({ open, onClose, card }: { open: boolean; onClose: () => void; card: Card | null }) {
  const { data, save } = useStore();
  const run = useAction();
  const accounts = alive(data.accounts).filter((a) => !a.archived);
  const [f, setF] = useState({ name: '', institution: 'Nubank', last4: '', limit: '', closingDay: '3', dueDay: '10', payAccountId: '', color: INSTITUTIONS.Nubank });
  useEffect(() => {
    if (!open) return;
    setF(card
      ? { name: card.name, institution: card.institution, last4: card.last4, limit: formatBRL(card.limit).replace('R$ ', ''), closingDay: String(card.closingDay), dueDay: String(card.dueDay), payAccountId: card.payAccountId, color: card.color }
      : { name: '', institution: 'Nubank', last4: '', limit: '', closingDay: '3', dueDay: '10', payAccountId: accounts[0]?.id ?? '', color: INSTITUTIONS.Nubank });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, card]);
  const payAcc = useMemo(() => accounts.find((a) => a.id === f.payAccountId), [accounts, f.payAccountId]);
  const submit = () => run(async () => {
    const limit = parseBRL(f.limit);
    const cd = Number(f.closingDay), dd = Number(f.dueDay);
    if (!payAcc) throw new Error('Escolha a conta que paga a fatura.');
    if (!limit || limit <= 0) throw new Error('Informe o limite.');
    if (!(cd >= 1 && cd <= 31 && dd >= 1 && dd <= 31)) throw new Error('Dias de fechamento e vencimento devem ser entre 1 e 31.');
    if (f.last4 && !/^\d{4}$/.test(f.last4)) throw new Error('Use só os 4 últimos dígitos.');
    const rec: Card = { ...(card ?? base()), name: f.name.trim() || f.institution, institution: f.institution, env: payAcc.env, last4: f.last4, limit, closingDay: cd, dueDay: dd, payAccountId: payAcc.id, color: f.color, archived: card?.archived ?? false };
    await save('cards', [rec]);
    onClose();
  }, card ? 'Cartão atualizado' : 'Cartão criado');
  const archive = () => run(async () => { await save('cards', [{ ...card!, archived: true }]); onClose(); }, 'Cartão arquivado');
  return (
    <Sheet open={open} onClose={onClose} title={card ? 'Editar cartão' : 'Novo cartão'}
      footer={<>{card && <button className="btn ghost" onClick={archive}>Arquivar</button>}<button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      {accounts.length === 0 && <p className="hint warn-box">Cadastre antes a conta que vai pagar a fatura.</p>}
      <div className="row2">
        <Field label="Instituição">{(id) => <select id={id} value={f.institution} onChange={(e) => setF({ ...f, institution: e.target.value, color: INSTITUTIONS[e.target.value] ?? f.color })}>{[...Object.keys(INSTITUTIONS), 'Outra'].map((i) => <option key={i}>{i}</option>)}</select>}</Field>
        <Field label="Apelido">{(id) => <input id={id} value={f.name} placeholder={f.institution} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
      </div>
      <div className="row2">
        <Field label="Limite">{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} />}</Field>
        <Field label="4 últimos dígitos" hint="Opcional. Nunca o número completo.">{(id) => <input id={id} inputMode="numeric" maxLength={4} value={f.last4} onChange={(e) => setF({ ...f, last4: e.target.value.replace(/\D/g, '') })} />}</Field>
      </div>
      <div className="row2">
        <Field label="Dia do fechamento">{(id) => <input id={id} type="number" min={1} max={31} value={f.closingDay} onChange={(e) => setF({ ...f, closingDay: e.target.value })} />}</Field>
        <Field label="Dia do vencimento">{(id) => <input id={id} type="number" min={1} max={31} value={f.dueDay} onChange={(e) => setF({ ...f, dueDay: e.target.value })} />}</Field>
      </div>
      <Field label="Conta pagadora" hint={payAcc ? `Ambiente do cartão: ${envLabel(payAcc.env)}` : undefined}>{(id) => <select id={id} value={f.payAccountId} onChange={(e) => setF({ ...f, payAccountId: e.target.value })}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
    </Sheet>
  );
}
