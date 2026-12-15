import { useEffect, useState } from 'react';
import { Delete } from 'lucide-react';
import { useStore } from '../data/store';
import { Logo, useAction } from '../ui/kit';
import { clearPin, lockoutSeconds, pinLength, verifyPin } from '../data/pin';

/** Primeiro acesso: login Google e criação/vínculo da planilha dedicada. */
export function Onboarding() {
  const store = useStore();
  const run = useAction();
  const [found, setFound] = useState<{ id: string; name: string }[] | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (store.user && !store.spreadsheetId && found === null) {
      store.findSpreadsheets().then(setFound).catch(() => setFound([]));
    }
  }, [store, found]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); await run(fn, ok); setBusy(false); };

  return (
    <div className="gate">
      <div className="gate-card">
        <Logo size={56} />
        <h1>Flux</h1>
        {!store.user ? (
          <>
            <p>Seu controle financeiro pessoal e profissional, com os dados numa planilha do seu Google Drive.</p>
            <button className="btn primary full" disabled={busy} onClick={() => act(store.signIn)}>Entrar com Google</button>
            <small className="muted">O Flux só acessa as planilhas que ele mesmo criar no seu Drive.</small>
          </>
        ) : (
          <>
            <p>Olá! Falta escolher onde ficam os dados.</p>
            {found && found.length > 0 && (
              <div className="found">
                <span className="small muted">Planilhas do Flux encontradas no seu Drive:</span>
                {found.map((f) => <button key={f.id} className="btn full ghost" disabled={busy} onClick={() => act(() => store.linkSpreadsheet(f.id), 'Planilha vinculada')}>Usar “{f.name}”</button>)}
              </div>
            )}
            <button className="btn primary full" disabled={busy} onClick={() => act(store.createSpreadsheet, 'Planilha criada no seu Drive')}>{busy ? 'Criando…' : 'Criar planilha nova'}</button>
            <details>
              <summary className="small">Vincular por link</summary>
              <div className="link-row">
                <input aria-label="Link ou ID da planilha" placeholder="Link da planilha do Flux" value={link} onChange={(e) => setLink(e.target.value)} />
                <button className="btn" disabled={busy} onClick={() => act(() => store.linkSpreadsheet(link), 'Planilha vinculada')}>Vincular</button>
              </div>
              <small className="muted">Só funciona com planilhas criadas pelo próprio Flux. Nada é sobrescrito.</small>
            </details>
          </>
        )}
      </div>
    </div>
  );
}

/** Tela de PIN. */
export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const store = useStore();
  const len = pinLength();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [wait, setWait] = useState(lockoutSeconds());

  useEffect(() => {
    if (!wait) return;
    const t = setInterval(() => setWait(lockoutSeconds()), 1000);
    return () => clearInterval(t);
  }, [wait]);

  useEffect(() => {
    if (pin.length !== len) return;
    verifyPin(pin).then((r) => {
      if (r.ok) onUnlock();
      else { setErr(r.lockout ? '' : 'PIN incorreto'); setWait(r.lockout); setPin(''); }
    });
  }, [pin, len, onUnlock]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) setPin((p) => (p.length < len && !wait ? p + e.key : p));
      if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [len, wait]);

  const forgot = async () => {
    if (store.mode === 'google') {
      try { await store.signIn(); clearPin(); onUnlock(); } catch (e) { setErr((e as Error).message); }
    } else if (confirm('Sem login Google, recuperar o PIN apaga os dados deste aparelho. Continuar?')) {
      clearPin();
      indexedDB.deleteDatabase(store.mode === 'demo' ? 'flux-demo' : 'flux-local');
      location.reload();
    }
  };

  return (
    <div className="gate lock">
      <div className="gate-card">
        <Logo size={48} />
        <h1>Digite seu PIN</h1>
        <div className="pin-dots" aria-label={`${pin.length} de ${len} dígitos`}>{Array.from({ length: len }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <p className="pin-msg" role="alert">{wait ? `Muitas tentativas. Aguarde ${wait}s.` : err}</p>
        <div className="keypad">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <button key={n} disabled={!!wait} onClick={() => setPin((p) => p + n)}>{n}</button>)}
          <span />
          <button disabled={!!wait} onClick={() => setPin((p) => p + '0')}>0</button>
          <button aria-label="Apagar" onClick={() => setPin((p) => p.slice(0, -1))}><Delete size={20} /></button>
        </div>
        <button className="link small" onClick={forgot}>Esqueci o PIN</button>
      </div>
    </div>
  );
}
