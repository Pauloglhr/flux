/**
 * Login Google com Google Identity Services (modelo de token, sem segredo no cliente).
 *
 * Escopo mínimo: drive.file (o app só enxerga as planilhas que ele mesmo criou) + email
 * para conferir se quem entrou é o titular autorizado (VITE_ALLOWED_EMAIL).
 * O token de acesso dura ~1h e fica só em memória; nada de refresh token no navegador.
 */

const SCOPES = 'https://www.googleapis.com/auth/drive.file openid email';

export const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
export const ALLOWED_EMAIL = (import.meta.env.VITE_ALLOWED_EMAIL as string | undefined)?.trim().toLowerCase();

export const googleConfigured = () => Boolean(CLIENT_ID && ALLOWED_EMAIL);

interface TokenResponse { access_token: string; expires_in: number; error?: string; error_description?: string }
interface TokenClient { requestAccessToken(o?: { prompt?: string; login_hint?: string }): void; callback: (r: TokenResponse) => void }
declare global {
  interface Window {
    google?: { accounts: { oauth2: {
      initTokenClient(c: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string }) => void }): TokenClient;
      revoke(token: string, done: () => void): void;
    } } };
  }
}

let client: TokenClient | null = null;
let token: { value: string; expiresAt: number } | null = null;
let pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;
let email: string | null = null;

function loadScript(): Promise<void> {
  if (window.google?.accounts) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Não foi possível carregar o login do Google. Verifique a conexão.'));
    document.head.appendChild(s);
  });
}

async function getClient(): Promise<TokenClient> {
  if (client) return client;
  if (!CLIENT_ID) throw new Error('VITE_GOOGLE_CLIENT_ID não configurado.');
  await loadScript();
  client = window.google!.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPES,
    callback: (r) => {
      if (r.error || !r.access_token) pending?.reject(new Error(r.error_description || r.error || 'Login cancelado.'));
      else {
        token = { value: r.access_token, expiresAt: Date.now() + (r.expires_in - 60) * 1000 };
        pending?.resolve(r.access_token);
      }
      pending = null;
    },
    error_callback: (e) => { pending?.reject(new Error(e.type === 'popup_closed' ? 'Janela de login fechada.' : 'Falha no login do Google.')); pending = null; },
  });
  return client;
}

/** Pede um token. interactive=false tenta renovar sem mostrar tela de consentimento. */
export async function getToken(interactive = false): Promise<string> {
  if (token && Date.now() < token.expiresAt) return token.value;
  const c = await getClient();
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    c.requestAccessToken({ prompt: interactive ? 'consent' : '', login_hint: ALLOWED_EMAIL });
  });
}

/** Login completo: obtém token e confere se o e-mail é o do titular. */
export async function signIn(): Promise<string> {
  const t = await getToken(true);
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${t}` } });
  if (!res.ok) throw new Error('Não foi possível validar a conta Google.');
  const info = (await res.json()) as { email?: string; email_verified?: boolean };
  const e = info.email?.toLowerCase();
  if (!e || !info.email_verified || e !== ALLOWED_EMAIL) {
    await signOut();
    throw new Error('Esta conta Google não está autorizada a usar o Flux.');
  }
  email = e;
  return e;
}

export function currentEmail() { return email; }
export function hasValidToken() { return !!token && Date.now() < token.expiresAt; }

export async function signOut(): Promise<void> {
  const t = token?.value;
  token = null;
  email = null;
  if (t && window.google?.accounts) await new Promise<void>((r) => window.google!.accounts.oauth2.revoke(t, r));
}
