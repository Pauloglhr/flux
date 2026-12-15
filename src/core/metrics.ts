/**
 * Camada única de cálculos. Funções puras, sem I/O, todas testadas em tests/.
 */
import { invoiceSummary, invoiceMonths, invoiceMonthFor } from './cards';
import { addMonthsYM, daysInMonth, diffDays, inMonth, parts, ym, ymParts, type CivilDate, type YearMonth } from './dates';
import { allocateProportional, sum, type Cents } from './money';
import {
  alive, matchesEnv,
  type Account, type Budget, type Card, type Category, type DataSet, type EnvView, type Goal,
  type Project, type Regime, type Transaction,
} from './types';

/* ------------------------------------------------------------------ saldos */

/** Saldo de uma conta: só muda com lançamentos liquidados. Saldo inicial não é receita. */
export function accountBalance(account: Account, txs: Transaction[], until?: CivilDate): Cents {
  let bal = account.openingBalance;
  for (const t of alive(txs)) {
    if (t.status !== 'liquidado') continue;
    if (until && t.date > until) continue;
    if (t.accountId === account.id) {
      if (t.kind === 'receita') bal += t.amount;
      else if (t.kind === 'despesa' && !t.cardId) bal -= t.amount;
      else if (t.kind === 'estorno' && !t.cardId) bal += t.amount;
      else if (t.kind === 'pagamento_fatura') bal -= t.amount;
      else if (t.kind === 'transferencia') bal -= t.amount;
    }
    if (t.kind === 'transferencia' && t.toAccountId === account.id) bal += t.amount;
  }
  return bal;
}

export function viewAccounts(d: DataSet, view: EnvView): Account[] {
  return alive(d.accounts).filter((a) => !a.archived && matchesEnv(a.env, view));
}

export function totalBalance(d: DataSet, view: EnvView): Cents {
  return sum(viewAccounts(d, view).map((a) => accountBalance(a, d.transactions)));
}

/* --------------------------------------------- reconhecimento de despesas */

export interface ExpenseEntry {
  month: YearMonth;
  date: CivilDate | null; // null quando o reconhecimento é pelo mês da fatura
  amount: Cents; // negativo para estornos
  categoryId: string | null;
  tx: Transaction;
}

/**
 * Converte lançamentos em entradas de despesa conforme o regime:
 * - fatura (padrão): parcela de cartão no mês de vencimento da fatura dela
 * - competencia: parcela de cartão na data da compra (soma das parcelas = valor integral)
 * - caixa: cartão só entra quando a fatura é paga, rateado pelas categorias da fatura
 * Despesas fora do cartão entram na data em que foram liquidadas, nos três regimes.
 */
export function expenseEntries(d: DataSet, view: EnvView, regime: Regime): ExpenseEntry[] {
  const txs = alive(d.transactions).filter((t) => t.status !== 'cancelado' && matchesEnv(t.env, view));
  const out: ExpenseEntry[] = [];
  for (const t of txs) {
    const isExpense = t.kind === 'despesa', isRefund = t.kind === 'estorno';
    if (!isExpense && !isRefund) continue;
    const sign = isRefund ? -1 : 1;
    if (!t.cardId) {
      if (t.status !== 'liquidado') continue;
      out.push({ month: ym(t.date), date: t.date, amount: sign * t.amount, categoryId: t.categoryId, tx: t });
    } else if (regime === 'fatura' && t.invoiceMonth) {
      out.push({ month: t.invoiceMonth, date: null, amount: sign * t.amount, categoryId: t.categoryId, tx: t });
    } else if (regime === 'competencia') {
      out.push({ month: ym(t.date), date: t.date, amount: sign * t.amount, categoryId: t.categoryId, tx: t });
    }
  }
  if (regime === 'caixa') {
    const cards = alive(d.cards);
    for (const p of txs.filter((t) => t.kind === 'pagamento_fatura' && t.status === 'liquidado')) {
      const card = cards.find((c) => c.id === p.cardId);
      if (!card || !p.invoiceMonth) continue;
      const inv = invoiceSummary(card, p.invoiceMonth, d.transactions);
      const weights: Record<string, Cents> = {};
      for (const it of inv.items) {
        const k = it.categoryId ?? '__sem_categoria';
        weights[k] = (weights[k] ?? 0) + (it.kind === 'estorno' ? -it.amount : it.amount);
      }
      const alloc = allocateProportional(p.amount, weights);
      const keys = Object.keys(alloc);
      if (!keys.length) out.push({ month: ym(p.date), date: p.date, amount: p.amount, categoryId: null, tx: p });
      for (const k of keys) {
        out.push({ month: ym(p.date), date: p.date, amount: alloc[k], categoryId: k === '__sem_categoria' ? null : k, tx: p });
      }
    }
  }
  return out;
}

export function incomeTxs(d: DataSet, view: EnvView, month: YearMonth): Transaction[] {
  return alive(d.transactions).filter(
    (t) => t.kind === 'receita' && t.status === 'liquidado' && matchesEnv(t.env, view) && inMonth(t.date, month),
  );
}

/* ---------------------------------------------------------- resumo do mês */

export interface MonthSummary {
  income: Cents;
  expense: Cents;
  result: Cents;
  savingsRate: number | null; // null = "Sem base" (receita zero)
  pendingIn: Cents; // a receber
  pendingOut: Cents; // a pagar (contas fora do cartão)
  invoicesDue: Cents; // faturas em aberto que vencem no mês
  transfersIn: Cents; // entradas vindas do outro ambiente (fora do resultado)
  transfersOut: Cents;
}

const pendingDate = (t: Transaction) => t.dueDate ?? t.date;

export function monthSummary(d: DataSet, view: EnvView, month: YearMonth, regime: Regime): MonthSummary {
  const income = sum(incomeTxs(d, view, month).map((t) => t.amount));
  const expense = sum(expenseEntries(d, view, regime).filter((e) => e.month === month).map((e) => e.amount));
  const live = alive(d.transactions).filter((t) => matchesEnv(t.env, view));
  const pendingIn = sum(live.filter((t) => t.kind === 'receita' && t.status === 'pendente' && inMonth(pendingDate(t), month)).map((t) => t.amount));
  const pendingOut = sum(live.filter((t) => t.kind === 'despesa' && !t.cardId && t.status === 'pendente' && inMonth(pendingDate(t), month)).map((t) => t.amount));
  const invoicesDue = sum(alive(d.cards).filter((c) => matchesEnv(c.env, view)).map((c) => invoiceSummary(c, month, d.transactions).open));
  const { transfersIn, transfersOut } = interEnvTransfers(d, view, month);
  return {
    income, expense, result: income - expense,
    savingsRate: income > 0 ? (income - expense) / income : null,
    pendingIn, pendingOut, invoicesDue, transfersIn, transfersOut,
  };
}

/** Fluxo entre ambientes. Em "consolidado" é sempre zero: transferências internas se anulam. */
export function interEnvTransfers(d: DataSet, view: EnvView, month: YearMonth) {
  if (view === 'consolidado') return { transfersIn: 0, transfersOut: 0 };
  const accEnv = new Map(alive(d.accounts).map((a) => [a.id, a.env]));
  let transfersIn = 0, transfersOut = 0;
  for (const t of alive(d.transactions)) {
    if (t.kind !== 'transferencia' || t.status !== 'liquidado' || !inMonth(t.date, month)) continue;
    const from = accEnv.get(t.accountId ?? ''), to = accEnv.get(t.toAccountId ?? '');
    if (from === to) continue;
    if (to === view) transfersIn += t.amount;
    if (from === view) transfersOut += t.amount;
  }
  return { transfersIn, transfersOut };
}

/** Série dos últimos n meses terminando em `month`. */
export function evolution(d: DataSet, view: EnvView, month: YearMonth, regime: Regime, n = 6) {
  const entries = expenseEntries(d, view, regime);
  return Array.from({ length: n }, (_, i) => {
    const m = addMonthsYM(month, i - (n - 1));
    return {
      month: m,
      income: sum(incomeTxs(d, view, m).map((t) => t.amount)),
      expense: sum(entries.filter((e) => e.month === m).map((e) => e.amount)),
    };
  });
}

/* --------------------------------------------------------- por categoria */

export function topCategory(cats: Category[], id: string | null): Category | null {
  let c = cats.find((x) => x.id === id) ?? null;
  const seen = new Set<string>();
  while (c?.parentId && !seen.has(c.id)) {
    seen.add(c.id);
    c = cats.find((x) => x.id === c!.parentId) ?? c;
  }
  return c;
}

export function byCategory(d: DataSet, view: EnvView, month: YearMonth, regime: Regime) {
  const cats = d.categories;
  const map = new Map<string, Cents>();
  for (const e of expenseEntries(d, view, regime)) {
    if (e.month !== month) continue;
    const key = topCategory(cats, e.categoryId)?.id ?? '__sem';
    map.set(key, (map.get(key) ?? 0) + e.amount);
  }
  return [...map.entries()]
    .filter(([, v]) => v > 0)
    .map(([id, amount]) => ({ category: cats.find((c) => c.id === id) ?? null, amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function isEssential(t: Transaction, cats: Category[]): boolean {
  if (t.essential !== null) return t.essential;
  const c = cats.find((x) => x.id === t.categoryId);
  return c?.essential ?? false;
}

/* ----------------------------------------------------- metas e reservas */

export function goalReserved(goal: Goal, moves: DataSet['goalMoves']): Cents {
  return sum(alive(moves).filter((m) => m.goalId === goal.id).map((m) => m.amount));
}

export function reservedTotal(d: DataSet, view: EnvView): Cents {
  return sum(alive(d.goals).filter((g) => matchesEnv(g.env, view)).map((g) => goalReserved(g, d.goalMoves)));
}

export interface GoalProgress {
  reserved: Cents;
  remaining: Cents;
  pct: number;
  status: 'atingida' | 'vencida' | 'em_andamento' | 'sem_prazo';
  monthsLeft: number | null; // aportes restantes, contando o mês atual
  monthlyNeeded: Cents | null;
}

export function goalProgress(goal: Goal, moves: DataSet['goalMoves'], todayDate: CivilDate): GoalProgress {
  const reserved = goalReserved(goal, moves);
  const remaining = Math.max(0, goal.target - reserved);
  const pct = goal.target > 0 ? Math.min(1, reserved / goal.target) : 0;
  if (remaining === 0) return { reserved, remaining, pct, status: 'atingida', monthsLeft: 0, monthlyNeeded: 0 };
  if (!goal.deadline) return { reserved, remaining, pct, status: 'sem_prazo', monthsLeft: null, monthlyNeeded: null };
  if (goal.deadline < todayDate) return { reserved, remaining, pct, status: 'vencida', monthsLeft: 0, monthlyNeeded: null };
  const a = ymParts(ym(todayDate)), b = ymParts(ym(goal.deadline));
  const monthsLeft = (b.y - a.y) * 12 + (b.m - a.m) + 1;
  return { reserved, remaining, pct, status: 'em_andamento', monthsLeft, monthlyNeeded: Math.ceil(remaining / monthsLeft) };
}

/** Meses para atingir a meta com um aporte mensal informado. */
export function monthsToGoal(remaining: Cents, monthly: Cents): number | null {
  if (remaining <= 0) return 0;
  if (monthly <= 0) return null;
  return Math.ceil(remaining / monthly);
}

/* ------------------------------------------------ disponível para gastar
 * disponível = saldo em contas − reservas de metas − contas a pagar até o fim do mês
 *              − faturas em aberto até a do ciclo atual (inclusive).
 * Recebimentos pendentes aparecem à parte e não entram: o app prefere errar para menos.
 */

export interface Available {
  balance: Cents;
  reserved: Cents;
  free: Cents; // saldo bancário − reservas
  incomingRest: Cents; // a receber ainda neste mês (informativo: NÃO entra no disponível)
  outgoingRest: Cents; // contas pendentes até o fim do mês (inclui atrasadas)
  invoicesRest: Cents; // faturas em aberto até a do ciclo atual (o que já foi gasto no cartão)
  available: Cents; // pode ser negativo (déficit)
  daysLeft: number; // contando hoje
  daily: Cents | null;
}

export function availableToSpend(d: DataSet, view: EnvView, todayDate: CivilDate): Available {
  const month = ym(todayDate);
  const balance = totalBalance(d, view);
  const reserved = reservedTotal(d, view);
  const live = alive(d.transactions).filter((t) => matchesEnv(t.env, view) && t.status === 'pendente');
  const endOfMonth = `${month}-${String(daysInMonth(ymParts(month).y, ymParts(month).m)).padStart(2, '0')}`;
  const inRest = (t: Transaction) => pendingDate(t) <= endOfMonth; // inclui atrasados
  const incomingRest = sum(live.filter((t) => t.kind === 'receita' && inRest(t)).map((t) => t.amount));
  const outgoingRest = sum(live.filter((t) => t.kind === 'despesa' && !t.cardId && inRest(t)).map((t) => t.amount));
  let invoicesRest = 0;
  for (const c of alive(d.cards).filter((x) => matchesEnv(x.env, view))) {
    const cycle = invoiceMonthFor(c, todayDate); // fatura onde cairia uma compra feita hoje
    for (const m of invoiceMonths(c.id, d.transactions)) {
      if (m > cycle) continue; // parcelas futuras não reduzem o mês atual
      invoicesRest += invoiceSummary(c, m, d.transactions).open;
    }
  }
  const free = balance - reserved;
  // Conservador: só conta dinheiro que já está nas contas. Recebimentos pendentes podem atrasar.
  const available = free - outgoingRest - invoicesRest;
  const { y, m, d: day } = parts(todayDate);
  const daysLeft = daysInMonth(y, m) - day + 1;
  return {
    balance, reserved, free, incomingRest, outgoingRest, invoicesRest, available, daysLeft,
    daily: available > 0 ? Math.floor(available / daysLeft) : null,
  };
}

/* ------------------------------------------------------------ orçamentos */

export interface BudgetStatus {
  budget: Budget;
  spent: Cents;
  pct: number;
  remaining: Cents;
  projected: Cents | null; // só para o mês corrente
  level: 'ok' | 'atencao' | 'estourado';
}

/**
 * Gasto de um orçamento no mês. Orçamento de categoria inclui as subcategorias dela.
 * O orçamento geral usa o total de despesas do ambiente (não a soma dos orçamentos), sem dupla contagem.
 */
export function budgetStatus(d: DataSet, budget: Budget, month: YearMonth, regime: Regime, todayDate: CivilDate): BudgetStatus {
  const entries = expenseEntries(d, budget.env, regime).filter((e) => e.month === month);
  const ids = budget.categoryId ? descendants(d.categories, budget.categoryId) : null;
  const spent = sum(entries.filter((e) => !ids || (e.categoryId && ids.has(e.categoryId))).map((e) => e.amount));
  const pct = budget.amount > 0 ? spent / budget.amount : 0;
  let projected: Cents | null = null;
  if (ym(todayDate) === month) {
    const { y, m, d: day } = parts(todayDate);
    projected = Math.round((spent / day) * daysInMonth(y, m));
  }
  return {
    budget, spent, pct, remaining: budget.amount - spent, projected,
    level: pct >= 1 ? 'estourado' : pct >= 0.8 ? 'atencao' : 'ok',
  };
}

export function descendants(cats: Category[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of cats) if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); grew = true; }
  }
  return ids;
}

/* ------------------------------------------------------------- projetos */

export interface ProjectStatusInfo {
  contracted: Cents;
  received: Cents;
  pending: Cents;
  receipts: Transaction[];
}

export function projectContracted(p: Project): Cents {
  return p.billing === 'fixo' ? p.fixedAmount : Math.round(p.hours * p.hourlyRate);
}

export function projectStatus(p: Project, txs: Transaction[]): ProjectStatusInfo {
  const receipts = alive(txs).filter((t) => t.projectId === p.id && t.kind === 'receita' && t.status === 'liquidado');
  const received = sum(receipts.map((t) => t.amount));
  const contracted = projectContracted(p);
  return { contracted, received, pending: p.status === 'cancelado' ? 0 : Math.max(0, contracted - received), receipts };
}

export function professionalSummary(d: DataSet, month: YearMonth, regime: Regime) {
  const income = incomeTxs(d, 'profissional', month);
  const projects = alive(d.projects);
  const pjIds = new Set(projects.filter((p) => p.kind === 'pj').map((p) => p.id));
  const pj = sum(income.filter((t) => t.projectId && pjIds.has(t.projectId)).map((t) => t.amount));
  const freelance = sum(income.filter((t) => !t.projectId || !pjIds.has(t.projectId)).map((t) => t.amount));
  const expense = sum(expenseEntries(d, 'profissional', regime).filter((e) => e.month === month).map((e) => e.amount));
  const pending = sum(projects.filter((p) => p.kind === 'freelance').map((p) => projectStatus(p, d.transactions).pending));
  return { received: pj + freelance, pj, freelance, expense, net: pj + freelance - expense, pending };
}

/* ------------------------------------------------- contas a vencer / atraso */

export function isOverdue(t: Transaction, todayDate: CivilDate): boolean {
  return t.status === 'pendente' && pendingDate(t) < todayDate;
}

export function upcoming(d: DataSet, view: EnvView, todayDate: CivilDate, days: number): Transaction[] {
  return alive(d.transactions)
    .filter((t) => t.status === 'pendente' && !t.cardId && matchesEnv(t.env, view))
    .filter((t) => { const dd = diffDays(todayDate, pendingDate(t)); return dd <= days; })
    .sort((a, b) => pendingDate(a).localeCompare(pendingDate(b)));
}

export function cardsInView(d: DataSet, view: EnvView): Card[] {
  return alive(d.cards).filter((c) => !c.archived && matchesEnv(c.env, view));
}
