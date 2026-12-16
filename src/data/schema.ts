/**
 * Dicionário de campos: define a ordem das colunas de cada aba e como converter valores.
 * Mudou o esquema? Incremente SCHEMA_VERSION e adicione a migração em migrations.ts.
 */
import type { EntityName } from '../core/types';

export const SCHEMA_VERSION = 2;
/** Histórico: v1 = esquema inicial; v2 = coluna importBatch em transacoes + abas regras e importacoes. */

type FieldType = 'string' | 'number' | 'boolean' | 'nullstring' | 'nullboolean';
type Fields = [name: string, type: FieldType][];

const BASE: Fields = [
  ['id', 'string'], ['createdAt', 'string'], ['updatedAt', 'string'], ['deletedAt', 'nullstring'], ['version', 'number'],
];

export const SCHEMA: Record<EntityName, { tab: string; fields: Fields }> = {
  accounts: { tab: 'contas', fields: [...BASE,
    ['name', 'string'], ['institution', 'string'], ['env', 'string'], ['kind', 'string'], ['color', 'string'],
    ['openingBalance', 'number'], ['openingDate', 'string'], ['archived', 'boolean']] },
  cards: { tab: 'cartoes', fields: [...BASE,
    ['name', 'string'], ['institution', 'string'], ['env', 'string'], ['last4', 'string'], ['limit', 'number'],
    ['closingDay', 'number'], ['dueDay', 'number'], ['payAccountId', 'string'], ['color', 'string'], ['archived', 'boolean']] },
  categories: { tab: 'categorias', fields: [...BASE,
    ['name', 'string'], ['env', 'string'], ['kind', 'string'], ['parentId', 'nullstring'], ['essential', 'boolean'],
    ['color', 'string'], ['archived', 'boolean'], ['order', 'number']] },
  transactions: { tab: 'transacoes', fields: [...BASE,
    ['kind', 'string'], ['env', 'string'], ['date', 'string'], ['amount', 'number'], ['description', 'string'],
    ['categoryId', 'nullstring'], ['accountId', 'nullstring'], ['toAccountId', 'nullstring'], ['cardId', 'nullstring'],
    ['invoiceMonth', 'nullstring'], ['groupId', 'nullstring'], ['installment', 'number'], ['installments', 'number'],
    ['totalAmount', 'number'], ['status', 'string'], ['dueDate', 'nullstring'], ['method', 'string'],
    ['projectId', 'nullstring'], ['essential', 'nullboolean'], ['notes', 'string'],
    ['importBatch', 'nullstring']] }, // v2: novos campos sempre no FIM da lista
  projects: { tab: 'projetos', fields: [...BASE,
    ['client', 'string'], ['name', 'string'], ['billing', 'string'], ['fixedAmount', 'number'], ['hours', 'number'],
    ['hourlyRate', 'number'], ['status', 'string'], ['startDate', 'nullstring'], ['dueDate', 'nullstring'],
    ['accountId', 'nullstring'], ['kind', 'string']] },
  budgets: { tab: 'orcamentos', fields: [...BASE,
    ['env', 'string'], ['categoryId', 'nullstring'], ['amount', 'number']] },
  goals: { tab: 'metas', fields: [...BASE,
    ['name', 'string'], ['env', 'string'], ['target', 'number'], ['deadline', 'nullstring'], ['priority', 'boolean'], ['kind', 'string']] },
  goalMoves: { tab: 'aportes', fields: [...BASE,
    ['goalId', 'string'], ['date', 'string'], ['amount', 'number']] },
  rules: { tab: 'regras', fields: [...BASE,
    ['key', 'string'], ['env', 'string'], ['categoryId', 'string']] },
  imports: { tab: 'importacoes', fields: [...BASE,
    ['source', 'string'], ['fileName', 'string'], ['targetId', 'string'], ['invoiceMonth', 'nullstring'], ['created', 'number']] },
};

export const META_TAB = '_meta';

/** Registro → linha da planilha. Gravamos com valueInputOption=RAW: texto nunca vira fórmula. */
export function toRow(entity: EntityName, rec: Record<string, unknown>): (string | number | boolean)[] {
  return SCHEMA[entity].fields.map(([name, type]) => {
    const v = rec[name];
    if (v === null || v === undefined) return '';
    if (type === 'number') return Number(v);
    if (type === 'boolean' || type === 'nullboolean') return Boolean(v);
    return String(v);
  });
}

/** Linha da planilha → registro. Valida tipos básicos; linha sem id é ignorada. */
export function fromRow(entity: EntityName, header: string[], row: unknown[]): Record<string, unknown> | null {
  const rec: Record<string, unknown> = {};
  for (const [name, type] of SCHEMA[entity].fields) {
    const idx = header.indexOf(name);
    const raw = idx >= 0 ? row[idx] : undefined;
    const empty = raw === undefined || raw === null || raw === '';
    switch (type) {
      case 'number': rec[name] = empty ? 0 : Number(raw); if (Number.isNaN(rec[name])) return null; break;
      case 'boolean': rec[name] = raw === true || raw === 'TRUE' || raw === 'true'; break;
      case 'nullboolean': rec[name] = empty ? null : raw === true || raw === 'TRUE' || raw === 'true'; break;
      case 'nullstring': rec[name] = empty ? null : String(raw); break;
      default: rec[name] = empty ? '' : String(raw);
    }
  }
  return rec.id ? rec : null;
}
