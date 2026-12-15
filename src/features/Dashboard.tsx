import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ArrowLeftRight, ChevronLeft, ChevronRight, CreditCard, Plus, Target } from 'lucide-react';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Bar, Empty, Money, Panel, Pct } from '../ui/kit';
import { go } from '../ui/router';
import { availableToSpend, evolution, goalProgress, monthSummary, totalBalance, cardsInView } from '../core/metrics';
import { currentInvoiceMonth, invoiceSummary, limitAvailable } from '../core/cards';
import { formatBR, monthLabel, dayLabel, ym } from '../core/dates';
import { alive, matchesEnv, type Transaction } from '../core/types';
import { formatBRL } from '../core/money';
import { TxRow } from './Transactions';

const REGIME_LABEL = { fatura: 'por fatura', competencia: 'por competência', caixa: 'por caixa' } as const;

export function Dashboard({ onAdd, onEdit }: { onAdd: () => void; onEdit: (t: Transaction) => void }) {
  const { data } = useStore();
  const { view, month, regime, todayDate, privacy } = usePrefs();
  const s = useMemo(() => monthSummary(data, view, month, regime), [data, view, month, regime]);
  const balance = useMemo(() => totalBalance(data, view), [data, view]);
  const avail = useMemo(() => availableToSpend(data, view, todayDate), [data, view, todayDate]);
  const isCurrent = month === ym(todayDate);

  const recent = useMemo(() => alive(data.transactions)
    .filter((t) => matchesEnv(t.env, view) && t.status !== 'cancelado' && (!t.groupId || t.installment === 1) && t.date <= todayDate)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5), [data.transactions, view, todayDate]);

  const priority = alive(data.goals).find((g) => g.priority && matchesEnv(g.env, view)) ?? alive(data.goals).find((g) => matchesEnv(g.env, view));
  const cards = cardsInView(data, view);
  const noAccounts = alive(data.accounts).length === 0;

  return (
    <div className="dash">
      {noAccounts && (
        <Panel className="onboard-tip">
          <Empty title="Comece pelas suas contas" text="Cadastre a primeira conta com o saldo de hoje. O saldo inicial não conta como receita."
            action={<button className="btn primary" onClick={() => go('contas', { nova: 'conta' })}>Cadastrar conta</button>} />
        </Panel>
      )}

      <div className="kpis">
        <button className="kpi kpi-main" onClick={() => go('contas')}>
          <span className="kpi-l">Saldo em contas</span>
          <Money value={balance} className="kpi-v" />
          {isCurrent && (
            <span className="kpi-sub">
              {avail.available >= 0
                ? <>Livre para gastar <b><Money value={avail.available} /></b>{avail.daily !== null && <> · <Money value={avail.daily} />/dia</>}</>
                : <>Déficit previsto <b className="neg"><Money value={avail.available} /></b></>}
            </span>
          )}
        </button>
        <button className="kpi" onClick={() => go('transacoes', { tipo: 'receita' })}>
          <span className="kpi-l"><ArrowUpRight size={14} aria-hidden /> Receitas</span>
          <Money value={s.income} className="kpi-v" />
          {s.pendingIn > 0 && <span className="kpi-sub">+ <Money value={s.pendingIn} /> a receber</span>}
        </button>
        <button className="kpi" onClick={() => go('transacoes', { tipo: 'despesa' })}>
          <span className="kpi-l"><ArrowDownRight size={14} aria-hidden /> Despesas</span>
          <Money value={s.expense} className="kpi-v" />
          <span className="kpi-sub">{REGIME_LABEL[regime]}{s.pendingOut > 0 && <> · <Money value={s.pendingOut} /> a pagar</>}</span>
        </button>
        <div className="kpi">
          <span className="kpi-l">Resultado</span>
          <Money value={s.result} sign className={`kpi-v ${s.result < 0 ? 'neg' : ''}`} />
          <span className="kpi-sub">Economia <Pct value={s.savingsRate} />{(s.transfersIn > 0 || s.transfersOut > 0) && <> · <ArrowLeftRight size={12} aria-hidden /> <Money value={s.transfersIn - s.transfersOut} sign /> entre ambientes</>}</span>
        </div>
      </div>

      <div className="dash-grid">
        <div className="dash-main">
          <Panel title="Evolução" action={<span className="muted small">Últimos 6 meses · {REGIME_LABEL[regime]}</span>}>
            <EvolutionChart data={evolution(data, view, month, regime)} privacy={privacy} current={month} />
          </Panel>

          <Panel title="Últimas movimentações" action={<button className="link" onClick={() => go('transacoes')}>Ver todas</button>}>
            {recent.length === 0
              ? <Empty title="Nenhum lançamento ainda" text="Use o botão + para registrar o primeiro." />
              : <ul className="tx-list">{recent.map((t) => <TxRow key={t.id} t={t} onClick={() => onEdit(t)} showDate />)}</ul>}
            <button className="btn quick-add" onClick={onAdd}><Plus size={18} aria-hidden /> Registrar lançamento</button>
          </Panel>
        </div>

        <aside className="dash-side">
          {priority ? <GoalCard goalId={priority.id} /> : (
            <button className="panel side-empty" onClick={() => go('planejamento')}><Target size={18} aria-hidden /> Definir uma meta</button>
          )}
          {cards.length > 0 ? <CardCarousel /> : (
            <button className="panel side-empty" onClick={() => go('contas', { nova: 'cartao' })}><CreditCard size={18} aria-hidden /> Adicionar cartão</button>
          )}
        </aside>
      </div>
    </div>
  );
}

function EvolutionChart({ data, privacy, current }: { data: { month: string; income: number; expense: number }[]; privacy: boolean; current: string }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expense]));
  const H = 150;
  const desc = data.map((d) => `${monthLabel(d.month, true)}: receitas ${privacy ? 'ocultas' : formatBRL(d.income)}, despesas ${privacy ? 'ocultas' : formatBRL(d.expense)}`).join('; ');
  return (
    <figure className="evo" aria-label={`Gráfico de receitas e despesas. ${desc}`}>
      <div className="evo-bars" style={{ height: H }}>
        {data.map((d) => (
          <div key={d.month} className={`evo-col ${d.month === current ? 'cur' : ''}`} title={privacy ? monthLabel(d.month, true) : `${monthLabel(d.month)}\nReceitas ${formatBRL(d.income)}\nDespesas ${formatBRL(d.expense)}`}>
            <div className="evo-pair">
              <i className="inc" style={{ height: `${(d.income / max) * 100}%` }} />
              <i className="exp" style={{ height: `${(d.expense / max) * 100}%` }} />
            </div>
            <span>{monthLabel(d.month, true)}</span>
          </div>
        ))}
      </div>
      <figcaption className="legend"><span><i className="inc" />Receitas</span><span><i className="exp" />Despesas</span></figcaption>
    </figure>
  );
}

function GoalCard({ goalId }: { goalId: string }) {
  const { data } = useStore();
  const { todayDate } = usePrefs();
  const g = alive(data.goals).find((x) => x.id === goalId)!;
  const p = goalProgress(g, data.goalMoves, todayDate);
  return (
    <button className="panel goal-card" onClick={() => go('planejamento')}>
      <span className="goal-tag"><Target size={14} aria-hidden /> Meta prioritária</span>
      <strong className="goal-name">{g.name}</strong>
      <div className="goal-vals"><Money value={p.reserved} /> <span>de <Money value={g.target} /></span></div>
      <div className="goal-bar"><i style={{ width: `${p.pct * 100}%` }} /></div>
      <span className="goal-foot">
        {p.status === 'atingida' ? 'Meta atingida 🎉' : p.status === 'vencida' ? 'Prazo vencido' : p.monthlyNeeded !== null
          ? <>Guardar <Money value={p.monthlyNeeded} />/mês até {formatBR(g.deadline!)}</> : 'Sem prazo definido'}
      </span>
    </button>
  );
}

function CardCarousel() {
  const { data } = useStore();
  const { view, todayDate } = usePrefs();
  const cards = cardsInView(data, view);
  const [i, setI] = useState(0);
  const c = cards[Math.min(i, cards.length - 1)];
  const m = currentInvoiceMonth(c, todayDate, data.transactions);
  const inv = invoiceSummary(c, m, data.transactions);
  const avail = limitAvailable(c, data.transactions);
  return (
    <Panel className="card-car" title={<span className="card-title"><span className="dot" style={{ background: c.color }} />{c.name}{c.last4 && <span className="muted"> •••• {c.last4}</span>}</span>}
      action={cards.length > 1 && (
        <div className="car-nav">
          <button className="icon-btn" aria-label="Cartão anterior" onClick={() => setI((i - 1 + cards.length) % cards.length)}><ChevronLeft size={16} /></button>
          <span className="muted small">{i + 1}/{cards.length}</span>
          <button className="icon-btn" aria-label="Próximo cartão" onClick={() => setI((i + 1) % cards.length)}><ChevronRight size={16} /></button>
        </div>
      )}>
      <button className="card-body" onClick={() => go('contas', { cartao: c.id })}>
        <span className="muted small">Fatura de {monthLabel(m)} · vence {formatBR(inv.due)}</span>
        <Money value={inv.open} className="card-open" />
        {inv.paid > 0 && <span className="muted small">Pago <Money value={inv.paid} /> de <Money value={inv.total} /></span>}
        <Bar value={c.limit - avail} max={c.limit} tone={avail < c.limit * 0.15 ? 'bad' : 'ink'} label="Limite utilizado" />
        <span className="small"><span className="muted">Disponível</span> <Money value={avail} /> <span className="muted">de <Money value={c.limit} /></span></span>
        <span className="muted small">Fecha em {formatBR(inv.closing)} · {dayLabel(inv.closing).split(',')[0]}</span>
      </button>
    </Panel>
  );
}
