/** Utilitários de texto compartilhados pelos leitores de fatura/extrato. */
import { daysInMonth, make, parts, type CivilDate } from '../core/dates';
import type { Cents } from '../core/money';
import type { TextLine } from './types';

export const MONTHS_PT: Record<string, number> = {
  JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12,
};

/**
 * Valor monetário brasileiro em centavos. Aceita "R$ 1.234,56", "R$ -150,01", "−R$ 0,50",
 * "-R$ 991,28", "- 50,00", "3,91". Retorna null se não for um valor.
 */
export function money(s: string): Cents | null {
  const t = s.replace(/ /g, ' ').replace(/[−–]/g, '-').trim();
  const m = t.match(/^(-)?\s*(?:R\$)?\s*(-)?\s*(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/);
  if (!m) return null;
  const v = Number(m[3].replace(/\./g, '')) * 100 + Number(m[4]);
  return m[1] || m[2] ? -v : v;
}

/** "Parcela 4/12", "PARC 06/12", "Parc. 3 de 10" → {k, n}. */
export function installmentOf(desc: string): { k: number; n: number } | null {
  const m = desc.match(/\bparc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/i);
  if (!m) return null;
  const k = Number(m[1]), n = Number(m[2]);
  return k >= 1 && n >= 2 && k <= n ? { k, n } : null;
}

/** Descrição sem o marcador de parcela, para exibir e agrupar. */
export function stripInstallment(desc: string): string {
  return desc.replace(/\s*-?\s*\bparc(?:ela)?\.?\s*\d{1,2}\s*(?:\/|de)\s*\d{1,2}\b/i, '').replace(/^antecipada\s*-\s*/i, '').trim();
}

/**
 * Chave normalizada de estabelecimento: minúsculas, sem acentos, sem prefixos de adquirente
 * (MP*, EC *, DL*, PG *...), sem parcela, sem números e sem cidade/país no final quando reconhecíveis.
 */
export function merchantKey(desc: string): string {
  let s = stripInstallment(desc).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/^(?:(?:mp|ec|dl|pg|pag|ifd|ig|lite|mercado|mercadopago|pp|paypal|ebanx|ebn|hna|pix|gpay|ame)\s*\*\s*)+/g, '');
  s = s.replace(/\*/g, ' ').replace(/[^a-z\s]/g, ' ').replace(/\b(br|sao paulo|osasco|rio de janeiro|recife|barueri|bauru|curitiba)\b/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

/** Similaridade simples entre descrições (0..1), por tokens em comum. */
export function similarity(a: string, b: string): number {
  const ta = new Set(merchantKey(a).split(' ').filter((t) => t.length > 2));
  const tb = new Set(merchantKey(b).split(' ').filter((t) => t.length > 2));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  ta.forEach((t) => { if (tb.has(t) || [...tb].some((u) => u.startsWith(t) || t.startsWith(u))) common++; });
  return common / Math.min(ta.size, tb.size);
}

/**
 * Infere o ano de uma data "DD/MM" ou "DD MMM" sabendo que ela não pode ser posterior à `ref`
 * (data de fechamento ou vencimento). Compras de até 12 meses antes são aceitas.
 */
export function inferYear(day: number, month: number, ref: CivilDate): CivilDate {
  const r = parts(ref);
  const year = month > r.m || (month === r.m && day > r.d + 15) ? r.y - 1 : r.y;
  return make(year, month, Math.min(day, daysInMonth(year, month)));
}

/** Junta as linhas em um texto único (útil para regex de cabeçalho). */
export function fullText(lines: TextLine[]): string {
  return lines.map((l) => l.text).join('\n');
}

/**
 * Reconstrói linhas a partir dos itens de texto do pdf.js (agrupando por altura na página).
 * Itens na mesma linha (|Δy| < tolerância) viram células ordenadas por x.
 */
export function rowsFromItems(page: number, items: { str: string; x: number; y: number }[], tolerance = 2.5): TextLine[] {
  const rows: { y: number; items: { str: string; x: number }[] }[] = [];
  for (const it of items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
    const r = rows.find((row) => Math.abs(row.y - it.y) < tolerance);
    if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      const cells = r.items.sort((a, b) => a.x - b.x).map((i) => i.str.trim());
      return { page, cells, text: cells.join(' ') };
    });
}
