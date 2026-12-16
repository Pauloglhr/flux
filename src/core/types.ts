import type { Cents } from './money';
import type { CivilDate, YearMonth } from './dates';

export type Env = 'pessoal' | 'profissional';
export type EnvView = Env | 'consolidado';
export type Regime = 'fatura' | 'competencia' | 'caixa';

/** Campos comuns de todo registro persistido. */
export interface Base {
  id: string;
  createdAt: string; // timestamp UTC ISO
  updatedAt: string; // timestamp UTC ISO
  deletedAt: string | null; // exclusão lógica (lixeira)
  version: number;
}

export type AccountKind = 'corrente' | 'poupanca' | 'carteira' | 'pagamento';
export interface Account extends Base {
  name: string;
  institution: string;
  env: Env;
  kind: AccountKind;
  color: string;
  openingBalance: Cents; // saldo inicial: não é receita
  openingDate: CivilDate;
  archived: boolean;
}

export interface Card extends Base {
  name: string;
  institution: string;
  env: Env;
  last4: string;
  limit: Cents;
  closingDay: number;
  dueDay: number;
  payAccountId: string;
  color: string;
  archived: boolean;
}

export type CategoryKind = 'despesa' | 'receita';
export interface Category extends Base {
  name: string;
  env: Env;
  kind: CategoryKind;
  parentId: string | null;
  essential: boolean;
  color: string;
  archived: boolean;
  order: number;
}

/**
 * despesa / receita: eventos de consumo ou renda.
 * transferencia: move dinheiro entre contas (não é receita nem despesa).
 * pagamento_fatura: liquida a fatura de um cartão a partir de uma conta (não é despesa de consumo).
 * estorno: crédito que abate uma despesa (em cartão ou conta).
 */
export type TxKind = 'despesa' | 'receita' | 'transferencia' | 'pagamento_fatura' | 'estorno';
export type TxStatus = 'liquidado' | 'pendente' | 'cancelado';
export type PayMethod = 'pix' | 'debito' | 'credito' | 'dinheiro' | 'boleto' | 'transferencia' | 'outro';

export interface Transaction extends Base {
  kind: TxKind;
  env: Env;
  date: CivilDate; // data do evento (compra, recebimento, pagamento)
  amount: Cents; // sempre positivo; numa compra parcelada é o valor desta parcela
  description: string;
  categoryId: string | null;
  accountId: string | null; // conta movimentada (origem em transferências; pagadora em faturas)
  toAccountId: string | null; // destino de transferência
  cardId: string | null; // compra/estorno no cartão ou fatura paga
  invoiceMonth: YearMonth | null; // mês de vencimento da fatura desta parcela
  groupId: string | null; // evento de origem que agrupa parcelas
  installment: number; // parcela atual (1..n)
  installments: number; // total de parcelas
  totalAmount: Cents; // valor original do evento de origem
  status: TxStatus;
  dueDate: CivilDate | null; // vencimento (contas a pagar/receber)
  method: PayMethod;
  projectId: string | null;
  essential: boolean | null; // ajuste por lançamento; null = herda da categoria
  notes: string;
  importBatch: string | null; // lote de importação (PDF/CSV/OFX) que criou o registro
}

export type ProjectStatus = 'proposta' | 'andamento' | 'concluido' | 'cancelado';
export interface Project extends Base {
  client: string;
  name: string;
  billing: 'fixo' | 'hora';
  fixedAmount: Cents;
  hours: number;
  hourlyRate: Cents;
  status: ProjectStatus;
  startDate: CivilDate | null;
  dueDate: CivilDate | null;
  accountId: string | null;
  kind: 'freelance' | 'pj'; // remuneração PJ tratada separadamente
}

export interface Budget extends Base {
  env: Env;
  categoryId: string | null; // null = limite geral do ambiente
  amount: Cents; // limite mensal
}

export interface Goal extends Base {
  name: string;
  env: Env; // de qual ambiente a reserva virtual é descontada
  target: Cents;
  deadline: CivilDate | null;
  priority: boolean;
  kind: 'livre' | 'reserva_emergencia' | 'economia_mensal' | 'faturamento';
}

/** Aporte (+) ou retirada (−) virtual numa meta. Não movimenta dinheiro nem é despesa. */
export interface GoalMove extends Base {
  goalId: string;
  date: CivilDate;
  amount: Cents;
}

/** Regra aprendida: estabelecimento normalizado → categoria. */
export interface CategoryRule extends Base {
  key: string;
  env: Env;
  categoryId: string;
}

/** Lote de importação, para histórico e desfazer. */
export interface ImportBatch extends Base {
  source: string;
  fileName: string;
  targetId: string; // cartão ou conta
  invoiceMonth: YearMonth | null;
  created: number; // lançamentos criados
}

export interface DataSet {
  accounts: Account[];
  cards: Card[];
  categories: Category[];
  transactions: Transaction[];
  projects: Project[];
  budgets: Budget[];
  goals: Goal[];
  goalMoves: GoalMove[];
  rules: CategoryRule[];
  imports: ImportBatch[];
}

export type EntityName = keyof DataSet;
export const ENTITIES: EntityName[] = ['accounts', 'cards', 'categories', 'transactions', 'projects', 'budgets', 'goals', 'goalMoves', 'rules', 'imports'];

export function emptyData(): DataSet {
  return { accounts: [], cards: [], categories: [], transactions: [], projects: [], budgets: [], goals: [], goalMoves: [], rules: [], imports: [] };
}

export function alive<T extends Base>(list: T[]): T[] {
  return list.filter((x) => !x.deletedAt);
}

export function matchesEnv(env: Env, view: EnvView): boolean {
  return view === 'consolidado' || env === view;
}
