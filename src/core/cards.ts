import { addMonthsYM, clampDay, parts, ym, type CivilDate, type YearMonth } from './dates';
import { splitCents, sum, type Cents } from './money';
import { alive, type Card, type Transaction } from './types';

/**
 * Mês (YYYY-MM) de vencimento da fatura em que uma compra feita em `date` cai.
 *
 * Regra: a fatura fecha no `closingDay` (limitado ao último dia de meses curtos).
 * Compras feitas NO dia do fechamento ou depois entram na fatura seguinte (convenção
 * do "melhor dia de compra" usada pela maioria dos bancos). Se o banco considerar
 * outro ciclo, o usuário ajusta `invoiceMonth` manualmente no lançamento.
 * O vencimento cai no mesmo mês do fechamento quando dueDay > closingDay; senão, no mês seguinte.
 */
export function invoiceMonthFor(card: Pick<Card, 'closingDay' | 'dueDay'>, date: CivilDate): YearMonth {
  const { y, m, d } = parts(date);
  const closing = parts(clampDay(y, m, card.closingDay)).d;
  let closingMonth = ym(date);
  if (d >= closing) closingMonth = addMonthsYM(closingMonth, 1);
  return card.dueDay > card.closingDay ? closingMonth : addMonthsYM(closingMonth, 1);
}

export function closingDate(card: Pick<Card, 'closingDay' | 'dueDay'>, invoiceMonth: YearMonth): CivilDate {
  const closingMonth = card.dueDay > card.closingDay ? invoiceMonth : addMonthsYM(invoiceMonth, -1);
  const [y, m] = closingMonth.split('-').map(Number);
  return clampDay(y, m, card.closingDay);
}

export function dueDate(card: Pick<Card, 'dueDay'>, invoiceMonth: YearMonth): CivilDate {
  const [y, m] = invoiceMonth.split('-').map(Number);
  return clampDay(y, m, card.dueDay);
}

/**
 * Gera as parcelas de uma compra. Cada parcela vai para a fatura seguinte à anterior.
 * `firstInvoice` permite ajustar a fatura da primeira parcela (compra no dia do fechamento, ciclo do banco etc.).
 * `startAt` permite gerar só as parcelas faltantes (ex.: compra 2/6 já existente).
 */
export function buildInstallments(params: {
  total: Cents;
  installments: number;
  card: Pick<Card, 'closingDay' | 'dueDay'>;
  date: CivilDate;
  firstInvoice?: YearMonth;
  startAt?: number;
}): { installment: number; amount: Cents; invoiceMonth: YearMonth }[] {
  const { total, installments, card, date } = params;
  const parts_ = splitCents(total, installments);
  const first = params.firstInvoice ?? invoiceMonthFor(card, date);
  const start = params.startAt ?? 1;
  return parts_
    .map((amount, i) => ({ installment: i + 1, amount, invoiceMonth: addMonthsYM(first, i) }))
    .filter((p) => p.installment >= start);
}

export interface InvoiceSummary {
  cardId: string;
  month: YearMonth;
  closing: CivilDate;
  due: CivilDate;
  charges: Cents; // compras/parcelas
  credits: Cents; // estornos
  total: Cents; // charges - credits
  paid: Cents;
  open: Cents; // total - paid (nunca negativo)
  items: Transaction[];
  payments: Transaction[];
}

const isCardCharge = (t: Transaction, cardId: string) =>
  t.cardId === cardId && t.kind === 'despesa' && t.status !== 'cancelado';
const isCardCredit = (t: Transaction, cardId: string) =>
  t.cardId === cardId && t.kind === 'estorno' && t.status !== 'cancelado';
const isPayment = (t: Transaction, cardId: string) =>
  t.cardId === cardId && t.kind === 'pagamento_fatura' && t.status === 'liquidado';

export function invoiceSummary(card: Card, month: YearMonth, txs: Transaction[]): InvoiceSummary {
  const live = alive(txs).filter((t) => t.invoiceMonth === month);
  const items = live.filter((t) => isCardCharge(t, card.id) || isCardCredit(t, card.id));
  const payments = live.filter((t) => isPayment(t, card.id));
  const charges = sum(items.filter((t) => t.kind === 'despesa').map((t) => t.amount));
  const credits = sum(items.filter((t) => t.kind === 'estorno').map((t) => t.amount));
  const total = charges - credits;
  const paid = sum(payments.map((t) => t.amount));
  return {
    cardId: card.id, month,
    closing: closingDate(card, month), due: dueDate(card, month),
    charges, credits, total, paid, open: Math.max(0, total - paid), items, payments,
  };
}

/** Todos os meses com fatura (com lançamentos ou pagamentos) para um cartão, em ordem. */
export function invoiceMonths(cardId: string, txs: Transaction[]): YearMonth[] {
  const set = new Set<YearMonth>();
  alive(txs).forEach((t) => { if (t.cardId === cardId && t.invoiceMonth) set.add(t.invoiceMonth); });
  return [...set].sort();
}

/** Limite ocupado = soma de tudo ainda não pago em todas as faturas (atual e futuras). */
export function limitUsed(card: Card, txs: Transaction[]): Cents {
  return sum(invoiceMonths(card.id, txs).map((m) => invoiceSummary(card, m, txs).open));
}

export function limitAvailable(card: Card, txs: Transaction[]): Cents {
  return card.limit - limitUsed(card, txs);
}

/** Fatura "atual": a do mês em que uma compra feita hoje cairia, ou a mais antiga ainda em aberto antes dela. */
export function currentInvoiceMonth(card: Card, todayDate: CivilDate, txs: Transaction[]): YearMonth {
  const next = invoiceMonthFor(card, todayDate);
  const openBefore = invoiceMonths(card.id, txs)
    .filter((m) => m < next)
    .find((m) => invoiceSummary(card, m, txs).open > 0);
  return openBefore ?? next;
}
