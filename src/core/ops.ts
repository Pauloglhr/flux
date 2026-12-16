/**
 * Construtores de registros. Geram objetos completos e consistentes; a gravação fica com o store.
 */
import { buildInstallments } from './cards';
import type { CivilDate, YearMonth } from './dates';
import type { Cents } from './money';
import type { Base, Card, Env, PayMethod, Transaction } from './types';

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function base(id?: string, now = new Date().toISOString()): Base {
  return { id: id ?? uid(), createdAt: now, updatedAt: now, deletedAt: null, version: 1 };
}

export function touch<T extends Base>(rec: T, patch: Partial<T>): T {
  return { ...rec, ...patch, updatedAt: new Date().toISOString(), version: rec.version + 1 };
}

const txDefaults = (): Omit<Transaction, keyof Base | 'kind' | 'env' | 'date' | 'amount' | 'description'> => ({
  categoryId: null, accountId: null, toAccountId: null, cardId: null, invoiceMonth: null, groupId: null,
  installment: 1, installments: 1, totalAmount: 0, status: 'liquidado', dueDate: null, method: 'pix',
  projectId: null, essential: null, notes: '', importBatch: null,
});

export interface SimpleTxInput {
  kind: 'despesa' | 'receita' | 'estorno';
  env: Env;
  date: CivilDate;
  amount: Cents;
  description: string;
  categoryId: string | null;
  accountId: string | null;
  status?: Transaction['status'];
  dueDate?: CivilDate | null;
  method?: PayMethod;
  projectId?: string | null;
  notes?: string;
  essential?: boolean | null;
  id?: string;
}

export function simpleTx(i: SimpleTxInput): Transaction {
  return {
    ...base(i.id), ...txDefaults(),
    kind: i.kind, env: i.env, date: i.date, amount: i.amount, totalAmount: i.amount,
    description: i.description, categoryId: i.categoryId, accountId: i.accountId,
    status: i.status ?? 'liquidado', dueDate: i.dueDate ?? null, method: i.method ?? 'pix',
    projectId: i.projectId ?? null, notes: i.notes ?? '', essential: i.essential ?? null,
  };
}

/** Compra no cartão: um evento de origem (groupId) e n parcelas vinculadas, cada uma numa fatura. */
export function cardPurchase(i: {
  card: Card;
  date: CivilDate;
  total: Cents;
  installments: number;
  description: string;
  categoryId: string | null;
  firstInvoice?: YearMonth;
  startAt?: number;
  notes?: string;
  groupId?: string;
}): Transaction[] {
  const groupId = i.groupId ?? uid();
  return buildInstallments({
    total: i.total, installments: i.installments, card: i.card, date: i.date,
    firstInvoice: i.firstInvoice, startAt: i.startAt,
  }).map((p) => ({
    ...base(`${groupId}-${p.installment}`), ...txDefaults(),
    kind: 'despesa', env: i.card.env, date: i.date, amount: p.amount, description: i.description,
    categoryId: i.categoryId, cardId: i.card.id, invoiceMonth: p.invoiceMonth, groupId,
    installment: p.installment, installments: i.installments, totalAmount: i.total,
    status: 'liquidado', method: 'credito', notes: i.notes ?? '',
  }));
}

/** Estorno no cartão: crédito numa fatura, abatendo a categoria da compra original. */
export function cardRefund(i: { card: Card; date: CivilDate; amount: Cents; description: string; categoryId: string | null; invoiceMonth: YearMonth; groupId?: string | null }): Transaction {
  return {
    ...base(), ...txDefaults(),
    kind: 'estorno', env: i.card.env, date: i.date, amount: i.amount, totalAmount: i.amount,
    description: i.description, categoryId: i.categoryId, cardId: i.card.id, invoiceMonth: i.invoiceMonth,
    groupId: i.groupId ?? null, method: 'credito',
  };
}

/** Transferência entre contas (inclusive entre ambientes). Não é receita nem despesa. */
export function transfer(i: { fromAccountId: string; toAccountId: string; fromEnv: Env; date: CivilDate; amount: Cents; description?: string; id?: string }): Transaction {
  return {
    ...base(i.id), ...txDefaults(),
    kind: 'transferencia', env: i.fromEnv, date: i.date, amount: i.amount, totalAmount: i.amount,
    description: i.description || 'Transferência', accountId: i.fromAccountId, toAccountId: i.toAccountId,
    method: 'transferencia',
  };
}

/** Pagamento (total ou parcial) de fatura: reduz o saldo da conta e a obrigação, sem nova despesa. */
export function invoicePayment(i: { card: Card; accountId: string; invoiceMonth: YearMonth; date: CivilDate; amount: Cents; id?: string }): Transaction {
  return {
    ...base(i.id), ...txDefaults(),
    kind: 'pagamento_fatura', env: i.card.env, date: i.date, amount: i.amount, totalAmount: i.amount,
    description: `Fatura ${i.card.name}`, accountId: i.accountId, cardId: i.card.id, invoiceMonth: i.invoiceMonth,
    method: 'boleto',
  };
}

/**
 * Recebimento de projeto. O ID é derivado de uma chave de evento estável, então confirmar o
 * mesmo recebimento duas vezes produz o mesmo registro (upsert), sem duplicar a receita.
 */
export function projectReceipt(i: { eventKey: string; projectId: string; accountId: string; date: CivilDate; amount: Cents; description: string; categoryId: string | null }): Transaction {
  return simpleTx({
    id: `rcpt-${i.eventKey}`, kind: 'receita', env: 'profissional', date: i.date, amount: i.amount,
    description: i.description, categoryId: i.categoryId, accountId: i.accountId, projectId: i.projectId,
    method: 'pix',
  });
}
