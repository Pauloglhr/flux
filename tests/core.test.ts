import { describe, expect, it } from 'vitest';
import { formatBRL, parseBRL, splitCents, allocateProportional } from '../src/core/money';
import { addMonths, clampDay, formatBR, today } from '../src/core/dates';
import { invoiceMonthFor, invoiceSummary, limitAvailable, buildInstallments } from '../src/core/cards';
import {
  accountBalance, availableToSpend, budgetStatus, expenseEntries, goalProgress, monthSummary,
  monthsToGoal, projectStatus, totalBalance,
} from '../src/core/metrics';
import { base, cardPurchase, invoicePayment, projectReceipt, simpleTx, transfer, cardRefund } from '../src/core/ops';
import { emptyData, type Account, type Card, type Category, type DataSet, type Goal, type Project } from '../src/core/types';

/* ------------------------------------------------------------- fixtures */

function account(id: string, env: Account['env'], opening = 0): Account {
  return { ...base(id), name: id, institution: 'Teste', env, kind: 'corrente', color: '#000', openingBalance: opening, openingDate: '2026-01-01', archived: false };
}
function card(id: string, closingDay: number, dueDay: number, limit = 500000): Card {
  return { ...base(id), name: id, institution: 'Teste', env: 'pessoal', last4: '1234', limit, closingDay, dueDay, payAccountId: 'pessoal', color: '#000', archived: false };
}
function cat(id: string, parentId: string | null = null, essential = false): Category {
  return { ...base(id), name: id, env: 'pessoal', kind: 'despesa', parentId, essential, color: '#000', archived: false, order: 0 };
}
function data(partial: Partial<DataSet> = {}): DataSet {
  return { ...emptyData(), ...partial };
}

/* ---------------------------------------------------------------- money */

describe('dinheiro', () => {
  it('formata BRL', () => {
    expect(formatBRL(123456)).toBe('R$ 1.234,56');
    expect(formatBRL(-500)).toBe('-R$ 5,00');
  });
  it('interpreta valores brasileiros', () => {
    expect(parseBRL('1.234,56')).toBe(123456);
    expect(parseBRL('R$ 50')).toBe(5000);
    expect(parseBRL('12.5')).toBe(1250);
    expect(parseBRL('1.234')).toBe(123400);
    expect(parseBRL('abc')).toBeNull();
  });
  it('R$ 100 em 3x fecha exatamente em R$ 100,00', () => {
    const p = splitCents(10000, 3);
    expect(p).toEqual([3334, 3333, 3333]);
    expect(p.reduce((a, b) => a + b)).toBe(10000);
  });
  it('rateio proporcional soma exatamente e é determinístico', () => {
    const a = allocateProportional(10000, { b: 1, a: 1, c: 1 });
    expect(Object.values(a).reduce((s, v) => s + v)).toBe(10000);
    expect(a).toEqual({ a: 3334, b: 3333, c: 3333 });
  });
});

/* ----------------------------------------------------------------- datas */

describe('datas civis', () => {
  it('dia 31 em fevereiro vira o último dia', () => {
    expect(clampDay(2026, 2, 31)).toBe('2026-02-28');
    expect(clampDay(2028, 2, 31)).toBe('2028-02-29');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });
  it('formata DD/MM/AAAA', () => expect(formatBR('2026-12-05')).toBe('05/12/2026'));
  it('hoje respeita o fuso de Fortaleza', () => {
    // 02:00 UTC do dia 16 ainda é dia 15 em Fortaleza (UTC−3)
    expect(today('America/Fortaleza', new Date('2026-12-16T02:00:00Z'))).toBe('2026-12-15');
  });
});

/* ---------------------------------------------------------------- cartões */

describe('ciclo do cartão', () => {
  const c = card('nubank', 3, 10); // fecha dia 3, vence dia 10
  it('compra antes do fechamento cai na fatura do mês', () => expect(invoiceMonthFor(c, '2026-12-02')).toBe('2026-12'));
  it('compra no dia do fechamento vai para a fatura seguinte', () => expect(invoiceMonthFor(c, '2026-12-03')).toBe('2027-01'));
  it('virada de ano', () => expect(invoiceMonthFor(c, '2026-12-20')).toBe('2027-01'));
  it('vencimento antes do fechamento joga para o mês seguinte', () => {
    const itau = card('itau', 25, 5);
    expect(invoiceMonthFor(itau, '2026-12-10')).toBe('2027-01');
    expect(invoiceMonthFor(itau, '2026-12-26')).toBe('2027-02');
  });
  it('fechamento dia 30 em fevereiro usa o último dia', () => {
    const c30 = card('c30', 30, 8);
    expect(invoiceMonthFor(c30, '2026-02-27')).toBe('2026-03');
    expect(invoiceMonthFor(c30, '2026-02-28')).toBe('2026-04');
  });
  it('gera só as parcelas faltantes de uma compra já lançada (2/6)', () => {
    const p = buildInstallments({ total: 60000, installments: 6, card: c, date: '2026-10-01', startAt: 3 });
    expect(p.map((x) => x.installment)).toEqual([3, 4, 5, 6]);
  });
});

/* -------------------------------- critério 1: transferência entre ambientes */

describe('critério 1: transferência PJ → pessoal', () => {
  const pj = account('pj', 'profissional', 500000);
  const pes = account('pessoal', 'pessoal', 100000);
  const income = simpleTx({ kind: 'receita', env: 'profissional', date: '2026-12-05', amount: 300000, description: 'Cliente', categoryId: null, accountId: 'pj' });
  const before = data({ accounts: [pj, pes], transactions: [income] });
  const after = data({ accounts: [pj, pes], transactions: [income, transfer({ fromAccountId: 'pj', toAccountId: 'pessoal', fromEnv: 'profissional', date: '2026-12-10', amount: 100000 })] });

  it('reduz uma conta e aumenta a outra', () => {
    expect(accountBalance(pj, after.transactions)).toBe(accountBalance(pj, before.transactions) - 100000);
    expect(accountBalance(pes, after.transactions)).toBe(accountBalance(pes, before.transactions) + 100000);
  });
  it('saldo consolidado, receitas e resultado não mudam', () => {
    expect(totalBalance(after, 'consolidado')).toBe(totalBalance(before, 'consolidado'));
    const a = monthSummary(after, 'consolidado', '2026-12', 'fatura'), b = monthSummary(before, 'consolidado', '2026-12', 'fatura');
    expect(a.income).toBe(b.income);
    expect(a.result).toBe(b.result);
    expect(monthSummary(after, 'profissional', '2026-12', 'fatura').income).toBe(300000);
  });
  it('mostra o fluxo entre ambientes separado do resultado', () => {
    const s = monthSummary(after, 'pessoal', '2026-12', 'fatura');
    expect(s.transfersIn).toBe(100000);
    expect(s.income).toBe(0);
  });
});

/* --------------------------------------- critério 2: compra parcelada 12x */

describe('critério 2: R$ 1.200 em 12x', () => {
  const c = card('nubank', 3, 10);
  const acc = account('pessoal', 'pessoal', 1000000);
  const alim = cat('alimentacao');
  const purchase = cardPurchase({ card: c, date: '2026-12-01', total: 120000, installments: 12, description: 'Geladeira', categoryId: 'alimentacao' });
  const d0 = data({ accounts: [acc], cards: [c], categories: [alim], transactions: purchase });

  it('por fatura: R$ 100 em cada fatura', () => {
    const e = expenseEntries(d0, 'pessoal', 'fatura');
    expect(e).toHaveLength(12);
    expect(new Set(e.map((x) => x.amount))).toEqual(new Set([10000]));
    expect(monthSummary(d0, 'pessoal', '2026-12', 'fatura').expense).toBe(10000);
    expect(monthSummary(d0, 'pessoal', '2027-11', 'fatura').expense).toBe(10000);
  });
  it('competência: R$ 1.200 na data da compra', () => {
    expect(monthSummary(d0, 'pessoal', '2026-12', 'competencia').expense).toBe(120000);
  });
  it('caixa: zero até pagar, e nenhuma saída bancária', () => {
    expect(monthSummary(d0, 'pessoal', '2026-12', 'caixa').expense).toBe(0);
    expect(accountBalance(acc, d0.transactions)).toBe(1000000);
  });
  it('pagar R$ 100 gera R$ 100 em caixa sem duplicar o gasto', () => {
    const pay = invoicePayment({ card: c, accountId: 'pessoal', invoiceMonth: '2026-12', date: '2026-12-10', amount: 10000 });
    const d1 = { ...d0, transactions: [...purchase, pay] };
    expect(monthSummary(d1, 'pessoal', '2026-12', 'caixa').expense).toBe(10000);
    expect(monthSummary(d1, 'pessoal', '2026-12', 'fatura').expense).toBe(10000); // não soma de novo
    expect(accountBalance(acc, d1.transactions)).toBe(990000);
    expect(invoiceSummary(c, '2026-12', d1.transactions).open).toBe(0);
  });
  it('limite disponível considera todas as parcelas futuras', () => {
    expect(limitAvailable(c, d0.transactions)).toBe(500000 - 120000);
  });
});

/* ------------------------------------- critério 3: casos de borda do cartão */

describe('critério 3: pagamento parcial, estorno e juros', () => {
  const c = card('itau', 25, 5);
  const acc = account('pessoal', 'pessoal', 500000);
  const compra = cardPurchase({ card: c, date: '2026-11-10', total: 30000, installments: 1, description: 'Tênis', categoryId: 'compras' });
  const juros = cardPurchase({ card: c, date: '2026-11-24', total: 1500, installments: 1, description: 'Juros', categoryId: 'financeiras' });
  const estorno = cardRefund({ card: c, date: '2026-11-15', amount: 10000, description: 'Devolução parcial', categoryId: 'compras', invoiceMonth: '2026-12' });
  const parcial = invoicePayment({ card: c, accountId: 'pessoal', invoiceMonth: '2026-12', date: '2026-12-05', amount: 15000 });
  const txs = [...compra, ...juros, estorno, parcial];
  const d = data({ accounts: [acc], cards: [c], transactions: txs });

  it('fatura soma compras e juros, abate estorno e mostra o saldo em aberto', () => {
    const inv = invoiceSummary(c, '2026-12', txs);
    expect(inv.total).toBe(30000 + 1500 - 10000);
    expect(inv.open).toBe(21500 - 15000);
  });
  it('estorno abate o gasto da categoria', () => {
    expect(monthSummary(d, 'pessoal', '2026-12', 'fatura').expense).toBe(21500);
  });
  it('caixa rateia o pagamento parcial pelas categorias e soma exatamente', () => {
    const e = expenseEntries(d, 'pessoal', 'caixa');
    expect(e.reduce((s, x) => s + x.amount, 0)).toBe(15000);
    const compras = e.find((x) => x.categoryId === 'compras')!.amount;
    const fin = e.find((x) => x.categoryId === 'financeiras')!.amount;
    expect(compras + fin).toBe(15000);
    expect(compras).toBe(Math.round(15000 * 20000 / 21500)); // 13953 (maior resto)
  });
});

/* -------------------------------------- critério 4: projeto por hora */

describe('critério 4: projeto 10h × R$ 100', () => {
  const p: Project = { ...base('proj'), client: 'MA5', name: 'Site', billing: 'hora', fixedAmount: 0, hours: 10, hourlyRate: 10000, status: 'andamento', startDate: null, dueDate: null, accountId: 'pj', kind: 'freelance' };
  const r1 = projectReceipt({ eventKey: 'proj-1', projectId: 'proj', accountId: 'pj', date: '2026-12-01', amount: 40000, description: 'Entrada', categoryId: null });
  it('R$ 400 recebidos e R$ 600 pendentes', () => {
    const s = projectStatus(p, [r1]);
    expect(s.contracted).toBe(100000);
    expect(s.received).toBe(40000);
    expect(s.pending).toBe(60000);
  });
  it('confirmar o mesmo evento de novo gera o mesmo ID (upsert, sem duplicar)', () => {
    const again = projectReceipt({ eventKey: 'proj-1', projectId: 'proj', accountId: 'pj', date: '2026-12-01', amount: 40000, description: 'Entrada', categoryId: null });
    expect(again.id).toBe(r1.id);
    const byId = new Map([[r1.id, r1], [again.id, again]]);
    expect(projectStatus(p, [...byId.values()]).received).toBe(40000);
  });
});

/* ---------------------------------- critério 7: reserva virtual e orçamento */

describe('critério 7: reserva virtual', () => {
  const acc = account('pessoal', 'pessoal', 100000);
  const goal: Goal = { ...base('g'), name: 'Reserva', env: 'pessoal', target: 1000000, deadline: '2027-06-30', priority: true, kind: 'reserva_emergencia' };
  const move = { ...base('m'), goalId: 'g', date: '2026-12-10', amount: 20000 };
  const d = data({ accounts: [acc], goals: [goal], goalMoves: [move] });
  it('reduz o livre em R$ 200 sem mexer no saldo nem nas despesas', () => {
    const a = availableToSpend(d, 'pessoal', '2026-12-15');
    expect(a.balance).toBe(100000);
    expect(a.free).toBe(80000);
    expect(monthSummary(d, 'pessoal', '2026-12', 'fatura').expense).toBe(0);
  });
  it('fatura com parcelas futuras não estoura o orçamento duas vezes', () => {
    const c = card('nubank', 3, 10);
    const txs = cardPurchase({ card: c, date: '2026-12-01', total: 60000, installments: 6, description: 'TV', categoryId: 'compras' });
    const dd = data({ cards: [c], categories: [cat('compras')], transactions: txs });
    const b = { ...base('b'), env: 'pessoal' as const, categoryId: 'compras', amount: 20000 };
    expect(budgetStatus(dd, b, '2026-12', 'fatura', '2026-12-15').spent).toBe(10000);
  });
  it('orçamento da categoria inclui subcategorias sem dupla contagem', () => {
    const cats = [cat('alim'), cat('mercado', 'alim'), cat('delivery', 'alim')];
    const txs = [
      simpleTx({ kind: 'despesa', env: 'pessoal', date: '2026-12-02', amount: 5000, description: 'iFood', categoryId: 'delivery', accountId: 'x' }),
      simpleTx({ kind: 'despesa', env: 'pessoal', date: '2026-12-03', amount: 8000, description: 'Mercado', categoryId: 'mercado', accountId: 'x' }),
    ];
    const dd = data({ categories: cats, transactions: txs });
    const parent = { ...base('b1'), env: 'pessoal' as const, categoryId: 'alim', amount: 50000 };
    const child = { ...base('b2'), env: 'pessoal' as const, categoryId: 'delivery', amount: 3000 };
    expect(budgetStatus(dd, parent, '2026-12', 'fatura', '2026-12-15').spent).toBe(13000);
    expect(budgetStatus(dd, child, '2026-12', 'fatura', '2026-12-15').level).toBe('estourado');
  });
  it('disponível ignora recebimento pendente e desconta o ciclo atual do cartão, não as parcelas futuras', () => {
    const c = card('nubank', 3, 10);
    const acc2 = account('pessoal', 'pessoal', 500000);
    const compra = cardPurchase({ card: c, date: '2026-12-10', total: 60000, installments: 6, description: 'TV', categoryId: null });
    const aReceber = simpleTx({ kind: 'receita', env: 'pessoal', date: '2026-12-20', amount: 100000, description: 'Cliente', categoryId: null, accountId: 'pessoal', status: 'pendente' });
    const a = availableToSpend(data({ accounts: [acc2], cards: [c], transactions: [...compra, aReceber] }), 'pessoal', '2026-12-15');
    expect(a.invoicesRest).toBe(10000); // só a 1ª parcela (fatura de jan, ciclo atual)
    expect(a.incomingRest).toBe(100000);
    expect(a.available).toBe(500000 - 10000);
  });
});

/* ------------------------------------------------- critério 8: bordas */

describe('critério 8: casos de borda', () => {
  it('renda zero dá taxa de economia "sem base"', () => {
    expect(monthSummary(data(), 'consolidado', '2026-12', 'fatura').savingsRate).toBeNull();
  });
  it('meta vencida e meta sem aporte possível', () => {
    const g: Goal = { ...base('g'), name: 'x', env: 'pessoal', target: 1000, deadline: '2026-01-01', priority: false, kind: 'livre' };
    expect(goalProgress(g, [], '2026-12-15').status).toBe('vencida');
    expect(monthsToGoal(1000, 0)).toBeNull();
  });
  it('aporte mensal recalculado pelos meses restantes', () => {
    const g: Goal = { ...base('g'), name: 'x', env: 'pessoal', target: 120000, deadline: '2027-05-31', priority: false, kind: 'livre' };
    const p = goalProgress(g, [], '2026-12-15');
    expect(p.monthsLeft).toBe(6);
    expect(p.monthlyNeeded).toBe(20000);
  });
  it('despesa pendente não altera saldo e conta como a pagar', () => {
    const acc = account('a', 'pessoal', 10000);
    const t = simpleTx({ kind: 'despesa', env: 'pessoal', date: '2026-12-01', dueDate: '2026-12-20', amount: 3000, description: 'Luz', categoryId: null, accountId: 'a', status: 'pendente' });
    const d = data({ accounts: [acc], transactions: [t] });
    expect(accountBalance(acc, d.transactions)).toBe(10000);
    expect(monthSummary(d, 'pessoal', '2026-12', 'fatura').pendingOut).toBe(3000);
    expect(availableToSpend(d, 'pessoal', '2026-12-15').available).toBe(7000);
  });
  it('lançamento excluído logicamente não entra em nada', () => {
    const acc = account('a', 'pessoal', 0);
    const t = { ...simpleTx({ kind: 'receita', env: 'pessoal', date: '2026-12-01', amount: 3000, description: 'x', categoryId: null, accountId: 'a' }), deletedAt: '2026-12-02T00:00:00Z' };
    expect(accountBalance(acc, [t])).toBe(0);
  });
});
