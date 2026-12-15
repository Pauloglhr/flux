/**
 * Categorias iniciais (editáveis) e dados de DEMONSTRAÇÃO. Os dados de demonstração só são
 * usados no modo ?demo=1, que roda num banco local separado e mostra um aviso fixo na tela.
 */
import { addDays, addMonths, today, ym } from '../core/dates';
import { base, cardPurchase, invoicePayment, projectReceipt, simpleTx, transfer, uid } from '../core/ops';
import { emptyData, type Account, type Card, type Category, type DataSet, type Env, type Goal, type Project } from '../core/types';
import { dueDate } from '../core/cards';

type CatSpec = [name: string, color: string, essential: boolean, children?: string[]];

const PESSOAL_DESP: CatSpec[] = [
  ['Moradia', '#8B7CF6', true, ['Aluguel', 'Contas da casa', 'Manutenção']],
  ['Alimentação', '#F59E0B', true, ['Supermercado', 'Restaurantes', 'Delivery']],
  ['Transporte', '#3B82F6', true, ['Aplicativo', 'Combustível', 'Transporte público']],
  ['Saúde', '#10B981', true, ['Farmácia', 'Consultas', 'Plano de saúde']],
  ['Lazer', '#EC4899', false, ['Passeios', 'Eventos', 'Jogos']],
  ['Compras', '#F97316', false, ['Roupas', 'Eletrônicos', 'Casa']],
  ['Educação', '#06B6D4', true, ['Cursos', 'Livros', 'Faculdade']],
  ['Assinaturas', '#A855F7', false, ['Streaming', 'Apps']],
  ['Despesas financeiras', '#EF4444', true, ['Juros', 'Tarifas', 'IOF']],
];
const PESSOAL_REC: CatSpec[] = [['Salário e bolsas', '#22C55E', false], ['Reembolsos', '#84CC16', false], ['Outras receitas', '#14B8A6', false]];
const PROF_DESP: CatSpec[] = [
  ['Infraestrutura', '#3B82F6', true, ['Hospedagem', 'Domínios', 'APIs']],
  ['Software', '#8B5CF6', false, ['Ferramentas de IA', 'Licenças']],
  ['Equipamentos', '#F97316', false],
  ['Obrigações', '#EF4444', true, ['Impostos', 'Contabilidade', 'Taxas']],
  ['Serviços', '#06B6D4', false],
  ['Capacitação', '#10B981', false],
];
const PROF_REC: CatSpec[] = [['Remuneração PJ', '#22C55E', false], ['Freelance por projeto', '#84CC16', false], ['Freelance por hora', '#A3E635', false]];

export function defaultCategories(): Category[] {
  const out: Category[] = [];
  let order = 0;
  const add = (specs: CatSpec[], env: Env, kind: Category['kind']) => {
    for (const [name, color, essential, children] of specs) {
      const parent: Category = { ...base(), name, env, kind, parentId: null, essential, color, archived: false, order: order++ };
      out.push(parent);
      for (const c of children ?? []) out.push({ ...base(), name: c, env, kind, parentId: parent.id, essential, color, archived: false, order: order++ });
    }
  };
  add(PESSOAL_DESP, 'pessoal', 'despesa');
  add(PESSOAL_REC, 'pessoal', 'receita');
  add(PROF_DESP, 'profissional', 'despesa');
  add(PROF_REC, 'profissional', 'receita');
  return out;
}

/** Conjunto sintético para o modo demonstração. Nunca usado em produção. */
export function demoData(): DataSet {
  const d = emptyData();
  d.categories = defaultCategories();
  const cat = (name: string, env: Env = 'pessoal') => d.categories.find((c) => c.name === name && c.env === env)!.id;
  const t = today();
  const m0 = ym(t) + '-01';
  const day = (monthsAgo: number, dd: number) => addMonths(m0, -monthsAgo, dd);

  const acc = (name: string, institution: string, env: Env, color: string, opening: number): Account =>
    ({ ...base(), name, institution, env, kind: 'corrente', color, openingBalance: opening, openingDate: day(5, 1), archived: false });
  const nubank = acc('Nubank', 'Nubank', 'pessoal', '#8A05BE', 120000);
  const itauPJ = acc('Itaú PJ', 'Itaú', 'profissional', '#EC7000', 350000);
  const mp = acc('Mercado Pago', 'Mercado Pago', 'pessoal', '#00B1EA', 30000);
  d.accounts = [nubank, itauPJ, mp];

  const roxinho: Card = { ...base(), name: 'Nubank Roxinho', institution: 'Nubank', env: 'pessoal', last4: '4417', limit: 450000, closingDay: 3, dueDay: 10, payAccountId: nubank.id, color: '#8A05BE', archived: false };
  const bb: Card = { ...base(), name: 'BB Ourocard', institution: 'Banco do Brasil', env: 'pessoal', last4: '0921', limit: 600000, closingDay: 25, dueDay: 5, payAccountId: nubank.id, color: '#FCCF00', archived: false };
  d.cards = [roxinho, bb];

  const ma5: Project = { ...base(), client: 'MA5 Telecom', name: 'Novo site + Google Ads', billing: 'fixo', fixedAmount: 360000, hours: 0, hourlyRate: 0, status: 'andamento', startDate: day(1, 5), dueDate: addDays(t, 20), accountId: itauPJ.id, kind: 'freelance' };
  const acqua: Project = { ...base(), client: 'Acqua.Tís', name: 'Landing page', billing: 'hora', fixedAmount: 0, hours: 24, hourlyRate: 9000, status: 'concluido', startDate: day(2, 10), dueDate: day(1, 15), accountId: itauPJ.id, kind: 'freelance' };
  const orguel: Project = { ...base(), client: 'ORGUEL', name: 'Contrato PJ', billing: 'fixo', fixedAmount: 0, hours: 0, hourlyRate: 0, status: 'andamento', startDate: day(5, 1), dueDate: null, accountId: itauPJ.id, kind: 'pj' };
  d.projects = [ma5, acqua, orguel];

  const tx = d.transactions;
  for (let i = 5; i >= 0; i--) {
    tx.push(projectReceipt({ eventKey: `pj-${i}`, projectId: orguel.id, accountId: itauPJ.id, date: day(i, 5), amount: 180000, description: 'Remuneração PJ', categoryId: cat('Remuneração PJ', 'profissional') }));
    tx.push(transfer({ fromAccountId: itauPJ.id, toAccountId: nubank.id, fromEnv: 'profissional', date: day(i, 6), amount: 150000, description: 'Pró-labore' }));
    tx.push(simpleTx({ kind: 'despesa', env: 'pessoal', date: day(i, 8), amount: 75000, description: 'Aluguel', categoryId: cat('Aluguel'), accountId: nubank.id, method: 'pix' }));
    tx.push(simpleTx({ kind: 'despesa', env: 'pessoal', date: day(i, 12), amount: 28000 + i * 1500, description: 'Supermercado', categoryId: cat('Supermercado'), accountId: nubank.id, method: 'debito' }));
    tx.push(simpleTx({ kind: 'despesa', env: 'profissional', date: day(i, 15), amount: 4500, description: 'Hospedagem', categoryId: cat('Hospedagem', 'profissional'), accountId: itauPJ.id, method: 'credito' }));
    for (let k = 0; k < 6 - Math.floor(i / 2); k++) {
      const date = day(i, 2 + k * 4);
      if (date > t) continue;
      tx.push(...cardPurchase({ card: roxinho, date, total: 4500 + ((k * 1700 + i * 900) % 5000), installments: 1, description: k % 2 ? 'iFood' : 'Rappi', categoryId: cat('Delivery') }));
    }
    tx.push(...cardPurchase({ card: roxinho, date: day(i, 10), total: 5590, installments: 1, description: 'Streaming', categoryId: cat('Streaming') }));
  }
  tx.push(...cardPurchase({ card: bb, date: day(2, 14), total: 240000, installments: 10, description: 'Notebook', categoryId: cat('Eletrônicos') }));
  tx.push(simpleTx({ kind: 'despesa', env: 'pessoal', date: day(0, 14), amount: 18000, description: 'Show', categoryId: cat('Eventos'), accountId: mp.id, method: 'pix' }));
  tx.push(projectReceipt({ eventKey: 'acqua-1', projectId: acqua.id, accountId: itauPJ.id, date: day(1, 18), amount: 216000, description: 'Landing page', categoryId: cat('Freelance por hora', 'profissional') }));
  tx.push(projectReceipt({ eventKey: 'ma5-1', projectId: ma5.id, accountId: itauPJ.id, date: day(0, 4), amount: 180000, description: 'Entrada 50%', categoryId: cat('Freelance por projeto', 'profissional') }));
  tx.push(simpleTx({ kind: 'receita', env: 'profissional', date: addDays(t, 12), amount: 180000, description: 'MA5 — parcela final', categoryId: cat('Freelance por projeto', 'profissional'), accountId: itauPJ.id, status: 'pendente', projectId: ma5.id }));
  tx.push(simpleTx({ kind: 'despesa', env: 'pessoal', date: day(0, 1), dueDate: addDays(t, 4), amount: 11990, description: 'Internet', categoryId: cat('Contas da casa'), accountId: nubank.id, status: 'pendente', method: 'boleto' }));
  tx.push(simpleTx({ kind: 'despesa', env: 'profissional', date: day(0, 1), dueDate: addDays(t, 9), amount: 32000, description: 'DAS MEI', categoryId: cat('Impostos', 'profissional'), accountId: itauPJ.id, status: 'pendente', method: 'boleto' }));

  // faturas já vencidas foram pagas integralmente na data de vencimento
  for (const c of d.cards) {
    const months = [...new Set(tx.filter((x) => x.cardId === c.id && x.invoiceMonth).map((x) => x.invoiceMonth!))];
    for (const m of months) {
      const due = dueDate(c, m);
      if (due >= t) continue;
      const total = tx.filter((x) => x.kind === 'despesa' && x.cardId === c.id && x.invoiceMonth === m).reduce((s, x) => s + x.amount, 0);
      if (total > 0) tx.push(invoicePayment({ card: c, accountId: c.payAccountId, invoiceMonth: m, date: due, amount: total }));
    }
  }

  const goal: Goal = { ...base(), name: 'Reserva de emergência', env: 'pessoal', target: 1200000, deadline: addMonths(t, 10), priority: true, kind: 'reserva_emergencia' };
  d.goals = [goal];
  d.goalMoves = [0, 1, 2].map((i) => ({ ...base(uid()), goalId: goal.id, date: day(i, 7), amount: 30000 }));
  d.budgets = [
    { ...base(), env: 'pessoal', categoryId: cat('Delivery'), amount: 25000 },
    { ...base(), env: 'pessoal', categoryId: cat('Alimentação'), amount: 80000 },
    { ...base(), env: 'pessoal', categoryId: cat('Lazer'), amount: 30000 },
  ];
  return d;
}
