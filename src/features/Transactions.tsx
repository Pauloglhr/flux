import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ArrowLeftRight, CreditCard, FileUp, Search, SlidersHorizontal, Receipt } from 'lucide-react';
import { ImportSheet } from './Import';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Bar, Empty, Money, Panel, Segmented } from '../ui/kit';
import { byCategory, isOverdue } from '../core/metrics';
import { dayLabel, formatBR, monthLabel } from '../core/dates';
import { alive, matchesEnv, type Transaction } from '../core/types';
import { categoryOptions } from './TxForm';

const dayOf = (t: Transaction) => (t.status === 'pendente' ? (t.dueDate ?? t.date) : t.date);

type Filter = 'todos' | 'despesa' | 'receita' | 'transferencia' | 'pendente';

export function TxRow({ t, onClick, showDate }: { t: Transaction; onClick: () => void; showDate?: boolean }) {
  const { data } = useStore();
  const { todayDate } = usePrefs();
  const cat = data.categories.find((c) => c.id === t.categoryId);
  const acc = data.accounts.find((a) => a.id === t.accountId);
  const to = data.accounts.find((a) => a.id === t.toAccountId);
  const card = data.cards.find((c) => c.id === t.cardId);
  const income = t.kind === 'receita';
  const neutral = t.kind === 'transferencia' || t.kind === 'pagamento_fatura';
  const Icon = t.kind === 'transferencia' ? ArrowLeftRight : t.kind === 'pagamento_fatura' ? Receipt : card ? CreditCard : income ? ArrowUpRight : ArrowDownRight;
  const amount = t.groupId && t.installments > 1 ? t.totalAmount : t.amount;
  const overdue = isOverdue(t, todayDate);
  const meta = [
    t.kind === 'transferencia' ? `${acc?.name ?? '?'} → ${to?.name ?? '?'}` : cat?.name,
    card ? `${card.name}${t.installments > 1 ? ` · ${t.installments}x` : ''}` : t.kind !== 'transferencia' ? acc?.name : null,
    showDate ? formatBR(t.date) : null,
  ].filter(Boolean).join(' · ');
  return (
    <li>
      <button className="tx" onClick={onClick}>
        <span className={`tx-ic ${income ? 'inc' : neutral ? 'neu' : 'exp'}`} aria-hidden><Icon size={16} /></span>
        <span className="tx-info">
          <span className="tx-t">{t.description}
            {t.status === 'pendente' && <span className={`chip-s ${overdue ? 'bad' : 'warn'}`}>{overdue ? 'atrasado' : income ? 'a receber' : 'a pagar'}</span>}
            {t.kind === 'estorno' && <span className="chip-s">estorno</span>}
          </span>
          <span className="tx-m">{meta}</span>
        </span>
        <Money value={income || t.kind === 'estorno' ? amount : neutral ? amount : -amount} sign={income || t.kind === 'estorno'} className={`tx-v ${income ? 'pos' : neutral ? '' : ''}`} />
      </button>
    </li>
  );
}

export function Transactions({ params, onEdit }: { params: URLSearchParams; onEdit: (t: Transaction) => void }) {
  const { data } = useStore();
  const { view, month, regime } = usePrefs();
  const [filter, setFilter] = useState<Filter>((params.get('tipo') as Filter) ?? 'todos');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(params.get('categoria') ?? '');
  const [src, setSrc] = useState(params.get('conta') ?? '');
  const [showFilters, setShowFilters] = useState(!!(params.get('categoria') || params.get('conta')));
  const [importOpen, setImportOpen] = useState(params.get('importar') === '1');

  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    const firstInst = new Map<string, number>();
    for (const t of alive(data.transactions)) if (t.groupId) firstInst.set(t.groupId, Math.min(firstInst.get(t.groupId) ?? Infinity, t.installment));
    return alive(data.transactions)
      .filter((t) => matchesEnv(t.env, view) && t.status !== 'cancelado')
      .filter((t) => !t.groupId || t.installment === firstInst.get(t.groupId))
      .filter((t) => (t.status === 'pendente' ? (t.dueDate ?? t.date) : t.date).startsWith(month))
      .filter((t) => {
        if (filter === 'pendente') return t.status === 'pendente';
        if (filter === 'despesa') return t.kind === 'despesa' || t.kind === 'estorno';
        if (filter === 'receita') return t.kind === 'receita';
        if (filter === 'transferencia') return t.kind === 'transferencia' || t.kind === 'pagamento_fatura';
        return true;
      })
      .filter((t) => !cat || t.categoryId === cat || data.categories.find((c) => c.id === t.categoryId)?.parentId === cat)
      .filter((t) => !src || t.accountId === src || t.cardId === src || t.toAccountId === src)
      .filter((t) => !query || `${t.description} ${t.notes} ${data.categories.find((c) => c.id === t.categoryId)?.name ?? ''}`.toLowerCase().includes(query))
      .sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || b.createdAt.localeCompare(a.createdAt));
  }, [data, view, month, filter, q, cat, src]);

  const groups = useMemo(() => {
    const g: { day: string; items: Transaction[] }[] = [];
    for (const t of list) {
      const day = dayOf(t);
      const last = g[g.length - 1];
      if (last?.day === day) last.items.push(t); else g.push({ day, items: [t] });
    }
    return g;
  }, [list]);

  const breakdown = useMemo(() => byCategory(data, view, month, regime), [data, view, month, regime]);
  const totalExp = breakdown.reduce((s, b) => s + b.amount, 0);
  const catOpts = categoryOptions(data.categories, view === 'consolidado' ? null : view, filter === 'receita' ? 'receita' : 'despesa');
  const srcOpts = [...alive(data.accounts).filter((a) => matchesEnv(a.env, view)).map((a) => ({ id: a.id, l: a.name })), ...alive(data.cards).filter((c) => matchesEnv(c.env, view)).map((c) => ({ id: c.id, l: `${c.name} (cartão)` }))];

  return (
    <div className="page-cols">
      <div className="col-main">
        <div className="toolbar">
          <div className="search"><Search size={16} aria-hidden /><input aria-label="Buscar lançamentos" placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <button className={`icon-btn bordered ${showFilters ? 'on' : ''}`} aria-expanded={showFilters} aria-label="Filtros" onClick={() => setShowFilters((s) => !s)}><SlidersHorizontal size={18} /></button>
          <button className="icon-btn bordered" aria-label="Importar fatura ou extrato" title="Importar fatura ou extrato (PDF, CSV, OFX)" onClick={() => setImportOpen(true)}><FileUp size={18} /></button>
        </div>
        <ImportSheet open={importOpen} onClose={() => setImportOpen(false)} />
        <Segmented size="sm" label="Filtrar por tipo" value={filter} onChange={setFilter}
          options={[{ value: 'todos', label: 'Todos' }, { value: 'despesa', label: 'Despesas' }, { value: 'receita', label: 'Receitas' }, { value: 'transferencia', label: 'Transf.' }, { value: 'pendente', label: 'Pendentes' }]} />
        {showFilters && (
          <div className="filters">
            <select aria-label="Categoria" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas as categorias</option>{catOpts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
            <select aria-label="Conta ou cartão" value={src} onChange={(e) => setSrc(e.target.value)}><option value="">Todas as contas</option>{srcOpts.map((s) => <option key={s.id} value={s.id}>{s.l}</option>)}</select>
            {(cat || src) && <button className="link" onClick={() => { setCat(''); setSrc(''); }}>Limpar</button>}
          </div>
        )}

        {groups.length === 0 ? (
          <Panel><Empty title={`Nada em ${monthLabel(month)}`} text={q || cat || src || filter !== 'todos' ? 'Nenhum lançamento com esses filtros.' : 'Os lançamentos do mês aparecem aqui.'} /></Panel>
        ) : groups.map((g) => (
          <section key={g.day} className="day-group">
            <h3 className="day-h">{dayLabel(g.day)}</h3>
            <ul className="tx-list panel">{g.items.map((t) => <TxRow key={t.id} t={t} onClick={() => onEdit(t)} />)}</ul>
          </section>
        ))}
        <p className="muted small center">Compras parceladas aparecem na data da compra com o valor total.</p>
      </div>

      <aside className="col-side">
        <Panel title="Para onde foi o dinheiro" action={<span className="muted small">{regime === 'fatura' ? 'por fatura' : regime === 'competencia' ? 'competência' : 'caixa'}</span>}>
          {breakdown.length === 0 ? <Empty title="Sem despesas no mês" /> : (
            <ul className="cat-list">
              {breakdown.map((b) => (
                <li key={b.category?.id ?? 'sem'}>
                  <button onClick={() => { setCat(b.category?.id ?? ''); setFilter('despesa'); setShowFilters(true); }}>
                    <span className="cat-row"><span><span className="dot" style={{ background: b.category?.color ?? '#999' }} />{b.category?.name ?? 'Sem categoria'}</span><span><Money value={b.amount} /> <span className="muted small">{Math.round((b.amount / totalExp) * 100)}%</span></span></span>
                    <Bar value={b.amount} max={breakdown[0].amount} tone={b.category?.color ?? 'ink'} label={b.category?.name} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </aside>
    </div>
  );
}
