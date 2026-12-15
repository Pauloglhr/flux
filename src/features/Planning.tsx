import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Pencil, Plus, Star, Target, Wallet } from 'lucide-react';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Bar, Empty, Field, Money, Panel, Sheet, useAction } from '../ui/kit';
import { go } from '../ui/router';
import { availableToSpend, budgetStatus, goalProgress, isOverdue, monthsToGoal, upcoming } from '../core/metrics';
import { diffDays, formatBR } from '../core/dates';
import { formatBRL, parseBRL } from '../core/money';
import { base } from '../core/ops';
import { alive, matchesEnv, type Budget, type Env, type Goal, type Transaction } from '../core/types';
import { categoryOptions } from './TxForm';

export function Planning({ onEdit }: { onEdit: (t: Transaction) => void }) {
  const { data } = useStore();
  const { view, month, regime, todayDate } = usePrefs();
  const [budgetForm, setBudgetForm] = useState<Budget | 'new' | null>(null);
  const [goalForm, setGoalForm] = useState<Goal | 'new' | null>(null);
  const [moveGoal, setMoveGoal] = useState<Goal | null>(null);
  const [window_, setWindow] = useState<7 | 15 | 30>(15);
  const budgets = alive(data.budgets).filter((b) => matchesEnv(b.env, view)).map((b) => budgetStatus(data, b, month, regime, todayDate)).sort((a, b) => b.pct - a.pct);
  const goals = alive(data.goals).filter((g) => matchesEnv(g.env, view)).sort((a, b) => Number(b.priority) - Number(a.priority));
  const due = useMemo(() => upcoming(data, view, todayDate, window_), [data, view, todayDate, window_]);
  const avail = availableToSpend(data, view, todayDate);
  const catName = (id: string | null) => (id ? data.categories.find((c) => c.id === id)?.name ?? 'Categoria removida' : 'Geral');

  return (
    <div className="page-cols">
      <div className="col-main">
        <Panel title="Disponível para gastar neste mês">
          <div className="avail">
            <div className="avail-main">
              <Money value={avail.available} className={`big ${avail.available < 0 ? 'neg' : ''}`} />
              {avail.daily !== null ? <span className="muted"><Money value={avail.daily} /> por dia nos próximos {avail.daysLeft} dias</span> : <span className="neg small">Os compromissos do mês passam do que você tem livre.</span>}
            </div>
            <dl className="calc small">
              <div><dt>Saldo em contas</dt><dd><Money value={avail.balance} /></dd></div>
              <div><dt>− Reservado em metas</dt><dd><Money value={avail.reserved} /></dd></div>
              <div><dt>− Contas a pagar no mês</dt><dd><Money value={avail.outgoingRest} /></dd></div>
              <div><dt>− Cartão (faturas em aberto e ciclo atual)</dt><dd><Money value={avail.invoicesRest} /></dd></div>
              <div className="muted"><dt>A receber no mês (não incluído)</dt><dd><Money value={avail.incomingRest} /></dd></div>
            </dl>
          </div>
          <p className="muted small">Conta só o dinheiro que já está nas contas. Recebimentos pendentes ficam de fora até caírem. Parcelas de meses futuros não entram.</p>
        </Panel>

        <Panel title="Orçamentos do mês" action={<button className="btn small" onClick={() => setBudgetForm('new')}><Plus size={16} aria-hidden /> Orçamento</button>}>
          {budgets.length === 0 ? <Empty icon={<Wallet />} title="Sem orçamentos" text="Defina um limite mensal por categoria (ex.: Delivery) para ver o ritmo de gasto." /> : (
            <ul className="budget-list">
              {budgets.map((b) => (
                <li key={b.budget.id}>
                  <div className="b-row">
                    <button className="link-strong" onClick={() => go('transacoes', { tipo: 'despesa', ...(b.budget.categoryId ? { categoria: b.budget.categoryId } : {}) })}>{catName(b.budget.categoryId)}</button>
                    <span><Money value={b.spent} /> <span className="muted">/ <Money value={b.budget.amount} /></span></span>
                    <button className="icon-btn" aria-label="Editar orçamento" onClick={() => setBudgetForm(b.budget)}><Pencil size={14} /></button>
                  </div>
                  <Bar value={b.spent} max={b.budget.amount} tone={b.level === 'estourado' ? 'bad' : b.level === 'atencao' ? 'warn' : 'lime'} label={catName(b.budget.categoryId)} />
                  <span className={`small ${b.level === 'estourado' ? 'neg' : 'muted'}`}>
                    {b.level === 'estourado' ? <>Estourou em <Money value={-b.remaining} /></> : <>Restam <Money value={b.remaining} /></>}
                    {b.projected !== null && b.projected > b.budget.amount && b.level !== 'estourado' && <> · no ritmo atual chega a <Money value={b.projected} /></>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Metas" action={<button className="btn small" onClick={() => setGoalForm('new')}><Plus size={16} aria-hidden /> Meta</button>}>
          {goals.length === 0 ? <Empty icon={<Target />} title="Nenhuma meta" text="Reserve dinheiro virtualmente para uma meta. Nada é movimentado no banco." /> : (
            <ul className="goal-list">
              {goals.map((g) => {
                const p = goalProgress(g, data.goalMoves, todayDate);
                return (
                  <li key={g.id}>
                    <div className="b-row">
                      <strong>{g.priority && <Star size={14} className="star" aria-label="Prioritária" />} {g.name}</strong>
                      <span><Money value={p.reserved} /> <span className="muted">/ <Money value={g.target} /></span></span>
                      <button className="icon-btn" aria-label="Editar meta" onClick={() => setGoalForm(g)}><Pencil size={14} /></button>
                    </div>
                    <Bar value={p.reserved} max={g.target} tone="lime" label={g.name} />
                    <div className="b-row small">
                      <span className="muted">
                        {p.status === 'atingida' ? 'Atingida' : p.status === 'vencida' ? `Prazo vencido em ${formatBR(g.deadline!)}` : p.monthlyNeeded !== null ? <>Guardar <Money value={p.monthlyNeeded} />/mês por {p.monthsLeft} {p.monthsLeft === 1 ? 'mês' : 'meses'}</> : 'Sem prazo'}
                      </span>
                      <button className="link" onClick={() => setMoveGoal(g)}>Aportar / retirar</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <aside className="col-side">
        <Panel title="Contas a vencer" action={
          <select aria-label="Janela" className="mini" value={window_} onChange={(e) => setWindow(Number(e.target.value) as 7 | 15 | 30)}>
            <option value={7}>7 dias</option><option value={15}>15 dias</option><option value={30}>30 dias</option>
          </select>}>
          {due.length === 0 ? <Empty icon={<CalendarClock />} title="Nada vencendo" text="Lance contas como “A pagar” com vencimento para vê-las aqui." /> : (
            <ul className="due-list">
              {due.map((t) => {
                const d = t.dueDate ?? t.date;
                const days = diffDays(todayDate, d);
                return (
                  <li key={t.id}>
                    <button onClick={() => onEdit(t)}>
                      <span><strong>{t.description}</strong><span className={`small ${isOverdue(t, todayDate) ? 'neg' : 'muted'}`}>{days < 0 ? `atrasada ${-days} dia(s)` : days === 0 ? 'vence hoje' : `em ${days} dia(s) · ${formatBR(d)}`}</span></span>
                      <Money value={t.kind === 'receita' ? t.amount : -t.amount} sign={t.kind === 'receita'} className={t.kind === 'receita' ? 'pos' : ''} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </aside>

      <BudgetForm open={!!budgetForm} budget={budgetForm === 'new' ? null : budgetForm} onClose={() => setBudgetForm(null)} />
      <GoalForm open={!!goalForm} goal={goalForm === 'new' ? null : goalForm} onClose={() => setGoalForm(null)} />
      <GoalMoveForm goal={moveGoal} onClose={() => setMoveGoal(null)} />
    </div>
  );
}

function BudgetForm({ open, onClose, budget }: { open: boolean; onClose: () => void; budget: Budget | null }) {
  const { data, save, remove } = useStore();
  const { view } = usePrefs();
  const run = useAction();
  const [env, setEnv] = useState<Env>('pessoal');
  const [cat, setCat] = useState('');
  const [amount, setAmount] = useState('');
  useEffect(() => {
    if (!open) return;
    setEnv(budget?.env ?? (view === 'profissional' ? 'profissional' : 'pessoal'));
    setCat(budget?.categoryId ?? '');
    setAmount(budget ? formatBRL(budget.amount).replace('R$ ', '') : '');
  }, [open, budget, view]);
  const cats = categoryOptions(data.categories, env, 'despesa');
  const submit = () => run(async () => {
    const cents = parseBRL(amount);
    if (!cents || cents <= 0) throw new Error('Informe o limite mensal.');
    const dup = alive(data.budgets).find((b) => b.env === env && b.categoryId === (cat || null) && b.id !== budget?.id);
    if (dup) throw new Error('Já existe um orçamento para essa categoria.');
    await save('budgets', [{ ...(budget ?? base()), env, categoryId: cat || null, amount: cents }]);
    onClose();
  }, 'Orçamento salvo');
  return (
    <Sheet open={open} onClose={onClose} title={budget ? 'Editar orçamento' : 'Novo orçamento'}
      footer={<>{budget && <button className="btn danger" onClick={() => run(async () => { await remove('budgets', [budget.id]); onClose(); }, 'Orçamento removido')}>Excluir</button>}<button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      <div className="row2">
        <Field label="Ambiente">{(id) => <select id={id} value={env} onChange={(e) => { setEnv(e.target.value as Env); setCat(''); }}><option value="pessoal">Pessoal</option><option value="profissional">Profissional</option></select>}</Field>
        <Field label="Categoria" hint="Categoria inclui as subcategorias.">{(id) => <select id={id} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Geral (todas as despesas)</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}</Field>
      </div>
      <Field label="Limite mensal">{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
    </Sheet>
  );
}

function GoalForm({ open, onClose, goal }: { open: boolean; onClose: () => void; goal: Goal | null }) {
  const { data, save, remove } = useStore();
  const run = useAction();
  const [f, setF] = useState({ name: '', target: '', deadline: '', priority: false, env: 'pessoal' as Env, kind: 'livre' as Goal['kind'] });
  useEffect(() => {
    if (!open) return;
    setF(goal ? { name: goal.name, target: formatBRL(goal.target).replace('R$ ', ''), deadline: goal.deadline ?? '', priority: goal.priority, env: goal.env, kind: goal.kind }
      : { name: '', target: '', deadline: '', priority: alive(data.goals).length === 0, env: 'pessoal', kind: 'livre' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, goal]);
  const submit = () => run(async () => {
    const target = parseBRL(f.target);
    if (!f.name.trim()) throw new Error('Dê um nome à meta.');
    if (!target || target <= 0) throw new Error('Informe o valor-alvo.');
    const rec: Goal = { ...(goal ?? base()), name: f.name.trim(), target, deadline: f.deadline || null, priority: f.priority, env: f.env, kind: f.kind };
    const others = f.priority ? alive(data.goals).filter((g) => g.priority && g.id !== rec.id).map((g) => ({ ...g, priority: false })) : [];
    await save('goals', [rec, ...others]);
    onClose();
  }, 'Meta salva');
  return (
    <Sheet open={open} onClose={onClose} title={goal ? 'Editar meta' : 'Nova meta'}
      footer={<>{goal && <button className="btn danger" onClick={() => run(async () => { await remove('goals', [goal.id]); onClose(); }, 'Meta removida')}>Excluir</button>}<button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      <Field label="Nome">{(id) => <input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Reserva de emergência" />}</Field>
      <div className="row2">
        <Field label="Valor-alvo">{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />}</Field>
        <Field label="Prazo">{(id) => <input id={id} type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} />}</Field>
      </div>
      <div className="row2">
        <Field label="Tipo">{(id) => <select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Goal['kind'] })}><option value="livre">Livre</option><option value="reserva_emergencia">Reserva de emergência</option><option value="economia_mensal">Economia mensal</option><option value="faturamento">Faturamento</option></select>}</Field>
        <Field label="Reservar de">{(id) => <select id={id} value={f.env} onChange={(e) => setF({ ...f, env: e.target.value as Env })}><option value="pessoal">Pessoal</option><option value="profissional">Profissional</option></select>}</Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.priority} onChange={(e) => setF({ ...f, priority: e.target.checked })} /> Meta prioritária (aparece no Início)</label>
    </Sheet>
  );
}

function GoalMoveForm({ goal, onClose }: { goal: Goal | null; onClose: () => void }) {
  const { data, save } = useStore();
  const { todayDate } = usePrefs();
  const run = useAction();
  const [amount, setAmount] = useState('');
  const [dir, setDir] = useState<'in' | 'out'>('in');
  const [sim, setSim] = useState('');
  useEffect(() => { setAmount(''); setDir('in'); setSim(''); }, [goal]);
  if (!goal) return null;
  const p = goalProgress(goal, data.goalMoves, todayDate);
  const free = availableToSpend(data, goal.env, todayDate).free;
  const simCents = parseBRL(sim);
  const months = simCents ? monthsToGoal(p.remaining, simCents) : null;
  const submit = () => run(async () => {
    const cents = parseBRL(amount);
    if (!cents || cents <= 0) throw new Error('Informe o valor.');
    if (dir === 'out' && cents > p.reserved) throw new Error('Retirada maior que o reservado.');
    if (dir === 'in' && cents > free) throw new Error(`Você tem ${formatBRL(Math.max(0, free))} livres para reservar.`);
    await save('goalMoves', [{ ...base(), goalId: goal.id, date: todayDate, amount: dir === 'in' ? cents : -cents }]);
    onClose();
  }, dir === 'in' ? 'Aporte registrado' : 'Retirada registrada');
  return (
    <Sheet open onClose={onClose} title={goal.name}
      footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Confirmar</button></>}>
      <p className="hint">Reserva virtual: o dinheiro continua na conta, mas sai do “livre para gastar”. Não é despesa.</p>
      <div className="seg" role="radiogroup" aria-label="Operação">
        <button role="radio" aria-checked={dir === 'in'} className={dir === 'in' ? 'on' : ''} onClick={() => setDir('in')}>Aportar</button>
        <button role="radio" aria-checked={dir === 'out'} className={dir === 'out' ? 'on' : ''} onClick={() => setDir('out')}>Retirar</button>
      </div>
      <div className="amount-in"><span aria-hidden>R$</span><input aria-label="Valor" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <p className="muted small">Reservado <Money value={p.reserved} /> · faltam <Money value={p.remaining} /> · livre agora <Money value={free} /></p>
      <Field label="Simular aporte mensal">{(id) => <input id={id} inputMode="decimal" placeholder="Ex.: 300" value={sim} onChange={(e) => setSim(e.target.value)} />}</Field>
      {sim && <p className="hint">{months === null ? 'Com esse aporte a meta não avança.' : months === 0 ? 'Meta já atingida.' : `Atinge a meta em ${months} ${months === 1 ? 'mês' : 'meses'}.`}</p>}
    </Sheet>
  );
}
