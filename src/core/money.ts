/** Valores monetários sempre em centavos inteiros. */
export type Cents = number;

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: Cents): string {
  // Intl usa espaço não separável depois de "R$"; trocamos por espaço comum para consistência.
  return BRL.format(cents / 100).replace(/ /g, ' ');
}

/**
 * Converte texto digitado em centavos. Aceita "1.234,56", "1234,56", "1234.56", "R$ 50", "50".
 * Retorna null se não houver número válido.
 */
export function parseBRL(input: string): Cents | null {
  let s = String(input).trim().replace(/[R$\s]/g, '');
  if (!s) return null;
  const neg = s.startsWith('-');
  s = s.replace(/-/g, '');
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if ((s.match(/\./g) ?? []).length > 1) {
    s = s.replace(/\./g, ''); // "1.234.567" = milhar
  } else if (/^\d{1,3}\.\d{3}$/.test(s)) {
    s = s.replace('.', ''); // "1.234" lido como milhar no padrão brasileiro
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return neg ? -cents : cents;
}

/**
 * Divide um total em n partes de centavos inteiros que somam exatamente o total.
 * O resíduo vai para as primeiras parcelas: 10000 / 3 = [3334, 3333, 3333].
 */
export function splitCents(total: Cents, n: number): Cents[] {
  if (!Number.isInteger(total)) throw new Error('total deve ser inteiro em centavos');
  if (!Number.isInteger(n) || n < 1) throw new Error('n deve ser inteiro >= 1');
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / n);
  const rest = abs - base * n;
  return Array.from({ length: n }, (_, i) => sign * (base + (i < rest ? 1 : 0)));
}

/**
 * Rateio proporcional determinístico pelo método do maior resto.
 * Distribui `amount` entre pesos; empate no resto é decidido pela ordem das chaves (ordem alfabética do id).
 */
export function allocateProportional(amount: Cents, weights: Record<string, Cents>): Record<string, Cents> {
  const keys = Object.keys(weights).filter((k) => weights[k] > 0).sort();
  const totalW = keys.reduce((s, k) => s + weights[k], 0);
  const out: Record<string, Cents> = {};
  if (totalW === 0 || amount === 0) return out;
  const raw = keys.map((k) => ({ k, exact: (amount * weights[k]) / totalW }));
  let assigned = 0;
  raw.forEach((r) => {
    out[r.k] = Math.floor(r.exact);
    assigned += out[r.k];
  });
  const remainder = amount - assigned;
  raw
    .map((r) => ({ k: r.k, frac: r.exact - Math.floor(r.exact) }))
    .sort((a, b) => b.frac - a.frac || (a.k < b.k ? -1 : 1))
    .slice(0, remainder)
    .forEach((r) => (out[r.k] += 1));
  return out;
}

export function sum(values: Cents[]): Cents {
  return values.reduce((s, v) => s + v, 0);
}
