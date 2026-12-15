import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Briefcase, ChevronLeft, ChevronRight, CloudOff, Eye, EyeOff, Home, Lock, Menu, Moon, PiggyBank, Plus, RefreshCw,
  Settings as SettingsIcon, Sun, Wallet, ArrowLeftRight, AlertTriangle, Check, LogIn,
} from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { StoreProvider, useStore } from './data/store';
import { PrefsProvider, usePrefs } from './ui/prefs';
import { Logo, Sheet, ToastProvider, useToast } from './ui/kit';
import { go, supportsViewTransitions, useRoute, type Route } from './ui/router';
import { addMonthsYM, monthLabel, ym } from './core/dates';
import type { EnvView, Transaction } from './core/types';
import { hasPin } from './data/pin';
import { Dashboard } from './features/Dashboard';
import { Transactions } from './features/Transactions';
import { Accounts } from './features/Accounts';
import { Freelances } from './features/Freelances';
import { Planning } from './features/Planning';
import { Settings } from './features/Settings';
import { TxForm } from './features/TxForm';
import { LockScreen, Onboarding } from './features/Gate';

const NAV: { route: Route; label: string; icon: typeof Home }[] = [
  { route: 'inicio', label: 'Início', icon: Home },
  { route: 'transacoes', label: 'Transações', icon: ArrowLeftRight },
  { route: 'contas', label: 'Contas e cartões', icon: Wallet },
  { route: 'freelances', label: 'Freelances', icon: Briefcase },
  { route: 'planejamento', label: 'Planejamento', icon: PiggyBank },
  { route: 'config', label: 'Configurações', icon: SettingsIcon },
];

export default function App() {
  return (
    <PrefsProvider>
      <ToastProvider>
        <StoreProvider>
          <Root />
        </StoreProvider>
      </ToastProvider>
    </PrefsProvider>
  );
}

function Root() {
  const store = useStore();
  const { lockMinutes } = usePrefs();
  const [locked, setLocked] = useState(hasPin());
  const last = useRef(Date.now());

  // bloqueio por inatividade
  useEffect(() => {
    const bump = () => { last.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const check = () => { if (hasPin() && lockMinutes > 0 && Date.now() - last.current > lockMinutes * 60_000) setLocked(true); };
    const t = setInterval(check, 15_000);
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', vis);
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [lockMinutes]);

  if (!store.ready) return <div className="splash" aria-busy="true"><Logo size={56} /></div>;
  if (store.needsOnboarding) return <Onboarding />;
  if (locked) return <LockScreen onUnlock={() => { last.current = Date.now(); setLocked(false); }} />;
  return <Shell onLock={() => setLocked(true)} />;
}

function Shell({ onLock }: { onLock: () => void }) {
  const { route, params } = useRoute();
  const store = useStore();
  const prefs = usePrefs();
  const [form, setForm] = useState<{ open: boolean; editing?: Transaction | null }>({ open: false });
  const [moreOpen, setMoreOpen] = useState(false);
  const openNew = useCallback(() => setForm({ open: true, editing: null }), []);
  const openEdit = useCallback((t: Transaction) => {
    // pagamento de fatura e estorno são editados pela tela do cartão (exclusão aqui)
    setForm({ open: true, editing: t });
  }, []);
  const title = NAV.find((n) => n.route === route)?.label ?? 'Início';

  // atalho de teclado: N = novo lançamento
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) && !document.querySelector('.overlay')) { e.preventDefault(); openNew(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [openNew]);

  return (
    <div className="shell">
      <a href="#conteudo" className="skip">Pular para o conteúdo</a>
      <nav className="sidebar" aria-label="Navegação principal">
        <a className="side-logo" href="#/inicio" aria-label="Flux, início"><Logo size={34} /></a>
        {NAV.map(({ route: r, label, icon: Icon }) => (
          <a key={r} href={`#/${r}`} className={`side-item ${route === r ? 'on' : ''}`} aria-current={route === r ? 'page' : undefined} data-tip={label} aria-label={label}>
            <Icon size={20} aria-hidden />
          </a>
        ))}
        <div className="side-spacer" />
        <button className="side-item" onClick={() => prefs.set('theme', prefs.theme === 'claro' ? 'escuro' : 'claro')} data-tip={prefs.theme === 'claro' ? 'Tema escuro' : 'Tema claro'} aria-label="Alternar tema">
          {prefs.theme === 'claro' ? <Moon size={20} /> : <Sun size={20} />}
        </button>
        {hasPin() && <button className="side-item" onClick={onLock} data-tip="Bloquear" aria-label="Bloquear agora"><Lock size={20} /></button>}
      </nav>

      <div className="main">
        {store.mode === 'demo' && <div className="banner">Demonstração com dados fictícios. Nada é salvo na sua planilha.</div>}
        {store.mode === 'local' && <div className="banner soft">Somente neste aparelho: configure o login Google para sincronizar (README).</div>}
        <header className="topbar">
          <div className="tb-left">
            <span className="mobile-logo"><Logo size={28} /></span>
            <h1>{title}</h1>
          </div>
          <div className="tb-filters">
            <EnvSwitch />
            {route !== 'config' && route !== 'contas' && <MonthSwitch />}
          </div>
          <div className="tb-actions">
            <button className="icon-btn bordered" onClick={() => prefs.set('privacy', !prefs.privacy)} aria-pressed={prefs.privacy} aria-label={prefs.privacy ? 'Mostrar valores' : 'Ocultar valores'} title={prefs.privacy ? 'Mostrar valores' : 'Ocultar valores'}>
              {prefs.privacy ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            <SyncBadge />
            <button className="btn primary add-desktop" onClick={openNew}><Plus size={18} aria-hidden /> Novo</button>
          </div>
        </header>

        <main id="conteudo" key={supportsViewTransitions ? undefined : route} className={`content ${supportsViewTransitions ? '' : 'page-enter'}`} tabIndex={-1}>
          {route === 'inicio' && <Dashboard onAdd={openNew} onEdit={openEdit} />}
          {route === 'transacoes' && <Transactions key={params.toString()} params={params} onEdit={openEdit} />}
          {route === 'contas' && <Accounts key={params.toString()} params={params} onEdit={openEdit} />}
          {route === 'freelances' && <Freelances />}
          {route === 'planejamento' && <Planning onEdit={openEdit} />}
          {route === 'config' && <Settings />}
        </main>
      </div>

      <nav className="bottomnav" aria-label="Navegação">
        <a href="#/inicio" className={route === 'inicio' ? 'on' : ''} aria-current={route === 'inicio' ? 'page' : undefined}><Home size={22} aria-hidden /><span>Início</span></a>
        <a href="#/transacoes" className={route === 'transacoes' ? 'on' : ''} aria-current={route === 'transacoes' ? 'page' : undefined}><ArrowLeftRight size={22} aria-hidden /><span>Transações</span></a>
        <button className="fab" onClick={openNew} aria-label="Adicionar lançamento"><Plus size={26} /></button>
        <a href="#/planejamento" className={route === 'planejamento' ? 'on' : ''} aria-current={route === 'planejamento' ? 'page' : undefined}><PiggyBank size={22} aria-hidden /><span>Planejamento</span></a>
        <button className={['contas', 'freelances', 'config'].includes(route) ? 'on' : ''} onClick={() => setMoreOpen(true)}><Menu size={22} aria-hidden /><span>Mais</span></button>
      </nav>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="Mais">
        <ul className="more-list">
          {NAV.filter((n) => ['contas', 'freelances', 'config'].includes(n.route)).map(({ route: r, label, icon: Icon }) => (
            <li key={r}><button onClick={() => { setMoreOpen(false); go(r); }}><Icon size={20} aria-hidden /> {label}</button></li>
          ))}
          <li><button onClick={() => prefs.set('theme', prefs.theme === 'claro' ? 'escuro' : 'claro')}>{prefs.theme === 'claro' ? <Moon size={20} /> : <Sun size={20} />} Tema {prefs.theme === 'claro' ? 'escuro' : 'claro'}</button></li>
          {hasPin() && <li><button onClick={() => { setMoreOpen(false); onLock(); }}><Lock size={20} /> Bloquear agora</button></li>}
        </ul>
      </Sheet>

      <TxForm open={form.open} editing={form.editing} onClose={() => setForm({ open: false })} />
      <UpdatePrompt />
    </div>
  );
}

function EnvSwitch() {
  const { view, set } = usePrefs();
  const opts: { value: EnvView; label: string; short: string }[] = [
    { value: 'pessoal', label: 'Pessoal', short: 'Pes.' }, { value: 'profissional', label: 'Profissional', short: 'Prof.' }, { value: 'consolidado', label: 'Consolidado', short: 'Tudo' },
  ];
  return (
    <div className="seg env" role="radiogroup" aria-label="Ambiente">
      {opts.map((o) => (
        <button key={o.value} role="radio" aria-checked={view === o.value} className={view === o.value ? 'on' : ''} onClick={() => set('view', o.value)}>
          <span className="lg">{o.label}</span><span className="sm" aria-hidden>{o.short}</span>
        </button>
      ))}
    </div>
  );
}

function MonthSwitch() {
  const { month, set, todayDate } = usePrefs();
  const cur = ym(todayDate);
  return (
    <div className="month" role="group" aria-label="Período">
      <button className="icon-btn" aria-label="Mês anterior" onClick={() => set('month', addMonthsYM(month, -1))}><ChevronLeft size={16} /></button>
      <button className="month-l" onClick={() => set('month', cur)} title="Voltar ao mês atual">{monthLabel(month)}</button>
      <button className="icon-btn" aria-label="Próximo mês" onClick={() => set('month', addMonthsYM(month, 1))}><ChevronRight size={16} /></button>
    </div>
  );
}

function SyncBadge() {
  const { sync, mode, syncNow } = useStore();
  const toast = useToast();
  if (mode !== 'google') return null;
  const map = {
    sincronizado: { icon: <Check size={16} />, label: 'Sincronizado', cls: 'ok' },
    sincronizando: { icon: <RefreshCw size={16} className="spin" />, label: 'Sincronizando', cls: '' },
    pendente: { icon: <RefreshCw size={16} />, label: `${sync.pending} pendente(s)`, cls: 'warn' },
    offline: { icon: <CloudOff size={16} />, label: `Offline${sync.pending ? ` · ${sync.pending} pendente(s)` : ''}`, cls: 'warn' },
    erro: { icon: <AlertTriangle size={16} />, label: 'Erro ao sincronizar', cls: 'bad' },
    entrar: { icon: <LogIn size={16} />, label: 'Entrar para sincronizar', cls: 'warn' },
    local: { icon: null, label: '', cls: '' },
  }[sync.state];
  return (
    <button className={`sync ${map.cls}`} onClick={async () => { try { await syncNow(true); } catch (e) { toast({ text: (e as Error).message, tone: 'erro' }); } }}
      title={`${map.label}${sync.lastSync ? ` · última: ${new Date(sync.lastSync).toLocaleString('pt-BR')}` : ''}${sync.error ? `\n${sync.error}` : ''}`} aria-label={`${map.label}. Tocar para sincronizar.`}>
      {map.icon}<span className="sync-l">{map.label}</span>
    </button>
  );
}

function UpdatePrompt() {
  const { needRefresh: [need], updateServiceWorker } = useRegisterSW();
  if (!need) return null;
  return (
    <div className="toasts"><div className="toast"><span>Nova versão do Flux disponível.</span><button onClick={() => updateServiceWorker(true)}>Atualizar</button></div></div>
  );
}
