/**
 * PIN local de 4 ou 6 dígitos. Guardamos só um hash PBKDF2-SHA256 com sal aleatório.
 *
 * Limitação honesta: um PIN de 4–6 dígitos tem no máximo 1 milhão de combinações. Ele impede
 * que alguém com o aparelho desbloqueado abra o app, mas não resiste a quem copiar os arquivos
 * do navegador e testar todas as combinações. A proteção de verdade é a conta Google + o
 * bloqueio de tela do próprio aparelho.
 */
const KEY = 'flux.pin';
const ATTEMPTS = 'flux.pin.attempts';
const ITER = 210_000;

interface Stored { salt: string; hash: string; iter: number; length: number }

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iter: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: iter }, key, 256);
  return b64(bits);
}

export function hasPin(): boolean { return !!localStorage.getItem(KEY); }
export function pinLength(): number { try { return (JSON.parse(localStorage.getItem(KEY)!) as Stored).length; } catch { return 4; } }

export async function setPin(pin: string): Promise<void> {
  if (!/^\d{4}$|^\d{6}$/.test(pin)) throw new Error('O PIN deve ter 4 ou 6 dígitos.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const stored: Stored = { salt: b64(salt), hash: await derive(pin, salt, ITER), iter: ITER, length: pin.length };
  localStorage.setItem(KEY, JSON.stringify(stored));
  localStorage.removeItem(ATTEMPTS);
}

export function clearPin(): void { localStorage.removeItem(KEY); localStorage.removeItem(ATTEMPTS); }

interface Attempts { fails: number; lockedUntil: number }
function getAttempts(): Attempts { try { return JSON.parse(localStorage.getItem(ATTEMPTS) ?? '') as Attempts; } catch { return { fails: 0, lockedUntil: 0 }; } }

/** Segundos restantes de bloqueio por tentativas erradas (0 = liberado). */
export function lockoutSeconds(): number { return Math.max(0, Math.ceil((getAttempts().lockedUntil - Date.now()) / 1000)); }

/**
 * Confere o PIN. A cada 5 erros seguidos, bloqueia por 30 s, 60 s, 120 s... (dobrando).
 */
export async function verifyPin(pin: string): Promise<{ ok: boolean; lockout: number }> {
  if (lockoutSeconds() > 0) return { ok: false, lockout: lockoutSeconds() };
  const raw = localStorage.getItem(KEY);
  if (!raw) return { ok: true, lockout: 0 };
  const s = JSON.parse(raw) as Stored;
  const ok = (await derive(pin, unb64(s.salt), s.iter)) === s.hash;
  const a = getAttempts();
  if (ok) { localStorage.removeItem(ATTEMPTS); return { ok: true, lockout: 0 }; }
  a.fails += 1;
  if (a.fails % 5 === 0) a.lockedUntil = Date.now() + 30_000 * 2 ** (a.fails / 5 - 1);
  localStorage.setItem(ATTEMPTS, JSON.stringify(a));
  return { ok: false, lockout: lockoutSeconds() };
}
