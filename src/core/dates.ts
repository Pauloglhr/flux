/**
 * Datas civis (sem fuso) no formato ISO "YYYY-MM-DD" e meses "YYYY-MM".
 * Nunca convertemos datas civis para Date/UTC, para que não "pulem" de dia entre dispositivos.
 */
export type CivilDate = string; // YYYY-MM-DD
export type YearMonth = string; // YYYY-MM

export const DEFAULT_TZ = 'America/Fortaleza';

const pad = (n: number) => String(n).padStart(2, '0');

export function parts(d: CivilDate) {
  const [y, m, day] = d.split('-').map(Number);
  return { y, m, d: day };
}

export function make(y: number, m: number, d: number): CivilDate {
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function ym(d: CivilDate): YearMonth {
  return d.slice(0, 7);
}

export function ymParts(v: YearMonth) {
  const [y, m] = v.split('-').map(Number);
  return { y, m };
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Dia do mês limitado ao último dia (dia 31 em fevereiro vira 28/29). */
export function clampDay(y: number, m: number, day: number): CivilDate {
  return make(y, m, Math.min(day, daysInMonth(y, m)));
}

export function addMonthsYM(v: YearMonth, n: number): YearMonth {
  const { y, m } = ymParts(v);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function addMonths(d: CivilDate, n: number, dayOverride?: number): CivilDate {
  const { d: day } = parts(d);
  const target = ymParts(addMonthsYM(ym(d), n));
  return clampDay(target.y, target.m, dayOverride ?? day);
}

export function addDays(d: CivilDate, n: number): CivilDate {
  const { y, m, d: day } = parts(d);
  const dt = new Date(Date.UTC(y, m - 1, day + n));
  return make(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function diffDays(a: CivilDate, b: CivilDate): number {
  const pa = parts(a), pb = parts(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000);
}

/** Hoje no fuso configurado, como data civil. */
export function today(tz: string = DEFAULT_TZ, now: Date = new Date()): CivilDate {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function formatBR(d: CivilDate): string {
  const { y, m, d: day } = parts(d);
  return `${pad(day)}/${pad(m)}/${y}`;
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export function monthLabel(v: YearMonth, short = false): string {
  const { y, m } = ymParts(v);
  const name = short ? MONTHS_SHORT[m - 1] : MONTHS[m - 1];
  return short ? name : `${name[0].toUpperCase()}${name.slice(1)} ${y}`;
}

export function dayLabel(d: CivilDate): string {
  const { y, m, d: day } = parts(d);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()];
  return `${wd[0].toUpperCase()}${wd.slice(1)}, ${pad(day)} ${MONTHS_SHORT[m - 1]}`;
}

export function inMonth(d: CivilDate | undefined | null, month: YearMonth): boolean {
  return !!d && d.startsWith(month);
}
