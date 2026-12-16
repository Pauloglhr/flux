import type { CivilDate, YearMonth } from '../core/dates';
import type { Cents } from '../core/money';

/** Uma linha visual extraída do arquivo, já separada em células (ordem da esquerda para a direita). */
export interface TextLine {
  page: number;
  cells: string[];
  text: string;
}

/**
 * compra: gasto (inclui parcelas)
 * credito: estorno/desconto que abate gasto
 * pagamento: pagamento de fatura (sai de uma conta bancária)
 * encargo: IOF, juros, tarifas, multas
 * receita / despesa: movimentos de conta corrente (OFX/extrato)
 */
export type LineKind = 'compra' | 'credito' | 'pagamento' | 'encargo' | 'receita' | 'despesa';

export interface ParsedLine {
  date: CivilDate;
  /** false quando a data é só a do ciclo (ex.: parcelas no Nubank), não a da compra */
  dateIsPurchase: boolean;
  description: string;
  /** sempre positivo; o sentido vem de `kind` */
  amount: Cents;
  kind: LineKind;
  installment: { k: number; n: number } | null;
  /** identificador único do banco, quando existe (OFX FITID) */
  bankId: string | null;
  raw: string;
}

export type SourceId = 'nubank-pdf' | 'nubank-csv' | 'bb-pdf' | 'ofx';

export interface ParsedStatement {
  source: SourceId;
  sourceLabel: string;
  institution: string; // casa com Card.institution / Account.institution
  type: 'fatura' | 'fatura-aberta' | 'extrato';
  last4: string | null;
  dueDate: CivilDate | null;
  closingDate: CivilDate | null;
  /** mês de vencimento da fatura (YYYY-MM), quando conhecido */
  invoiceMonth: YearMonth | null;
  /** soma esperada de compras + encargos − créditos (sem pagamentos), quando o arquivo informa */
  declaredTotal: Cents | null;
  lines: ParsedLine[];
  warnings: string[];
}

export class ImportError extends Error {
  constructor(message: string, public code: 'senha' | 'senha-incorreta' | 'formato' | 'escaneado' | 'vazio' = 'formato') {
    super(message);
  }
}
