import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { formatBRL, type Cents } from '../core/money';
import { usePrefs } from './prefs';

/* ------------------------------------------------------------ valores */

export function Money({ value, sign = false, className = '' }: { value: Cents; sign?: boolean; className?: string }) {
  const { privacy } = usePrefs();
  if (privacy) return <span className={`money masked ${className}`} aria-label="valor oculto">R$ ••••</span>;
  const txt = formatBRL(Math.abs(value));
  const prefix = value < 0 ? '−' : sign && value > 0 ? '+' : '';
  return <span className={`money ${className}`}>{prefix}{prefix ? ' ' : ''}{txt}</span>;
}

export function Pct({ value }: { value: number | null }) {
  const { privacy } = usePrefs();
  if (value === null) return <span className="muted" title="Sem receita no período para calcular">Sem base</span>;
  if (privacy) return <span className="masked">••%</span>;
  return <span>{(value * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span>;
}

/* ------------------------------------------------------------ básicos */

export function Panel({ title, action, children, className = '', onClick }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <section className={`panel ${className}`} onClick={onClick}>
      {(title || action) && <header className="panel-h"><h2>{title}</h2>{action}</header>}
      {children}
    </section>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, size }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: 'sm' }) {
  return (
    <div className={`seg ${size ?? ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <small className="muted">{hint}</small>}
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-ic" aria-hidden>{icon}</div>}
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function Bar({ value, max, tone = 'lime', label }: { value: number; max: number; tone?: 'lime' | 'warn' | 'bad' | 'ink' | string; label?: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const color = tone.startsWith('#') ? tone : `var(--${tone})`;
  return (
    <div className="bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <i style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

/* --------------------------------------------- painel inferior / modal */

export function Sheet({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (!open) return;
    last.current = document.activeElement;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('input,select,textarea,button:not(.sheet-x)');
    setTimeout(() => first?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && el) {
        const f = [...el.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href]')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; (last.current as HTMLElement | null)?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  // Portal no <body>: o painel fica acima de tudo, mesmo quando aberto de dentro do conteúdo
  // (que tem view-transition-name e por isso forma uma camada própria).
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet-h">
          <h3>{title}</h3>
          <button className="icon-btn sheet-x" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="sheet-b">{children}</div>
        {footer && <div className="sheet-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------- toasts / desfazer */

interface Toast { id: number; text: string; action?: { label: string; run: () => void }; tone?: 'erro' }
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((l) => [...l.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), t.action ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone ?? ''}`}>
            <span>{t.text}</span>
            {t.action && <button onClick={() => { t.action!.run(); setToasts((l) => l.filter((x) => x.id !== t.id)); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Executa uma ação assíncrona mostrando erro em toast. */
export function useAction() {
  const toast = useToast();
  return useCallback(async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast({ text: ok }); return true; }
    catch (e) { toast({ text: (e as Error).message, tone: 'erro' }); return false; }
  }, [toast]);
}

/* ------------------------------------------------------- logo */

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <circle cx="32" cy="32" r="32" fill="var(--lime)" />
      <path d="M18 24c6-6 14 6 28 0" stroke="#0E0E0E" strokeWidth="5.5" fill="none" strokeLinecap="round" />
      <path d="M18 34c6-6 14 6 28 0" stroke="#0E0E0E" strokeWidth="5.5" fill="none" strokeLinecap="round" />
      <path d="M18 44c4-4 8 1 13 0" stroke="#0E0E0E" strokeWidth="5.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Iniciais da instituição, como alternativa a logotipos. */
export function Initials({ name, color }: { name: string; color: string }) {
  const ini = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return <span className="initials" style={{ background: color }} aria-hidden>{ini}</span>;
}
