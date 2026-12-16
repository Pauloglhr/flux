/**
 * Sugestão de categoria, em ordem de prioridade:
 *  1. regra aprendida (você corrigiu esse estabelecimento antes)
 *  2. histórico (lançamento parecido já categorizado no mesmo ambiente)
 *  3. palavras-chave comuns (Uber → Transporte › Aplicativo etc.)
 */
import { alive, type Category, type CategoryRule, type Env, type Transaction } from '../core/types';
import { merchantKey, similarity } from './text';

export type CategorySource = 'regra' | 'historico' | 'palavra' | null;

/** Chave de regra: as duas primeiras palavras significativas do estabelecimento. */
export function ruleKey(desc: string): string {
  return merchantKey(desc).split(' ').filter((t) => t.length > 1).slice(0, 2).join(' ');
}

const KEYWORDS: [RegExp, string, string?][] = [
  [/\b(uber|99app|99 ?pop|cabify|indriver|uberrides)\b/i, 'Aplicativo', 'Transporte'],
  [/\b(ifood|rappi|ze delivery|aiqfome|delivery)\b/i, 'Delivery', 'Alimentação'],
  [/\b(supermercado|mercadinho|atacad|assai|carrefour|padaria|hortifruti|mercearia)\b/i, 'Supermercado', 'Alimentação'],
  [/\b(restaurante|lanchonete|burguer|burger|pizzaria|galetao|churrascaria|bar e|cafe|cafeteria|bombons|acai)\b/i, 'Restaurantes', 'Alimentação'],
  [/\b(drogaria|droga|farmacia|pague menos|drogasil|raia)\b/i, 'Farmácia', 'Saúde'],
  [/\b(posto|combustivel|shell|ipiranga|petrobras)\b/i, 'Combustível', 'Transporte'],
  [/\b(netflix|spotify|disney|hbo|max|prime video|globoplay|youtube premium|deezer)\b/i, 'Streaming', 'Assinaturas'],
  [/\b(google one|icloud|apple com bill|anthropic|claude|openai|chatgpt|notion|vivo anual|microsoft|adobe)\b/i, 'Apps', 'Assinaturas'],
  [/\biof\b/i, 'IOF', 'Despesas financeiras'],
  [/\b(juros|encargo|multa|mora)\b/i, 'Juros', 'Despesas financeiras'],
  [/\b(tarifa|anuidade)\b/i, 'Tarifas', 'Despesas financeiras'],
  [/\b(alura|udemy|kiwify|hotmart|coursera|curso|aceleradev)\b/i, 'Cursos', 'Educação'],
  [/\b(shein|youcom|renner|riachuelo|c&a|zara|centauro|netshoes)\b/i, 'Roupas', 'Compras'],
  [/\b(amazon|shopee|mercadolivre|mercado livre|aliexpress|magalu|americanas|casas bahia)\b/i, 'Compras'],
  [/\b(barbearia|salao|cabeleireiro)\b/i, 'Compras'],
  [/\b(cinema|ingresso|sympla|eventim|show)\b/i, 'Eventos', 'Lazer'],
  [/\b(steam|playstation|xbox|nintendo|league|riot)\b/i, 'Jogos', 'Lazer'],
  [/\b(hostinger|hostgator|vercel|netlify|registro br|godaddy|cloudflare|aws|digitalocean)\b/i, 'Hospedagem', 'Infraestrutura'],
];

export function suggestCategory(
  desc: string, env: Env, kind: 'despesa' | 'receita',
  ctx: { rules: CategoryRule[]; categories: Category[]; transactions: Transaction[] },
): { categoryId: string | null; source: CategorySource } {
  const cats = alive(ctx.categories).filter((c) => !c.archived && c.env === env && c.kind === kind);
  const valid = (id: string | null | undefined) => !!id && cats.some((c) => c.id === id);

  const key = ruleKey(desc);
  const rule = alive(ctx.rules).find((r) => r.env === env && r.key === key && valid(r.categoryId));
  if (rule) return { categoryId: rule.categoryId, source: 'regra' };

  let best: { id: string; score: number; date: string } | null = null;
  for (const t of alive(ctx.transactions)) {
    if (t.env !== env || !t.categoryId || !valid(t.categoryId)) continue;
    const s = similarity(desc, t.description);
    if (s >= 0.75 && (!best || s > best.score || (s === best.score && t.date > best.date))) best = { id: t.categoryId, score: s, date: t.date };
  }
  if (best) return { categoryId: best.id, source: 'historico' };

  const norm = desc.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[*]/g, ' ');
  for (const [re, name, parent] of KEYWORDS) {
    if (!re.test(norm)) continue;
    const byName = cats.filter((c) => c.name.toLowerCase() === name.toLowerCase());
    const pick = byName.find((c) => !parent || cats.find((p) => p.id === c.parentId)?.name === parent) ?? byName[0]
      ?? (parent ? cats.find((c) => c.name === parent && !c.parentId) : undefined);
    if (pick) return { categoryId: pick.id, source: 'palavra' };
  }
  return { categoryId: null, source: null };
}
