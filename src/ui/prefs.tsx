import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { today, ym, type YearMonth } from '../core/dates';
import type { EnvView, Regime } from '../core/types';

interface Prefs {
  theme: 'claro' | 'escuro';
  privacy: boolean;
  view: EnvView;
  regime: Regime;
  month: YearMonth;
  lockMinutes: number; // 0 = nunca bloquear por inatividade
}

interface PrefsValue extends Prefs {
  set: <K extends keyof Prefs>(k: K, v: Prefs[K]) => void;
  todayDate: string;
}

const KEY = 'flux.prefs';
const Ctx = createContext<PrefsValue | null>(null);
export const usePrefs = () => { const v = useContext(Ctx); if (!v) throw new Error('PrefsProvider ausente'); return v; };

function load(): Prefs {
  const def: Prefs = { theme: 'claro', privacy: false, view: 'consolidado', regime: 'fatura', month: ym(today()), lockMinutes: 5 };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    // o mês selecionado não persiste entre sessões: o app abre sempre no mês atual
    return { ...def, ...saved, month: def.month };
  } catch { return def; }
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(load);
  const [todayDate, setToday] = useState(today());

  useEffect(() => {
    const { month: _m, ...persist } = prefs;
    void _m;
    localStorage.setItem(KEY, JSON.stringify(persist));
    document.documentElement.dataset.theme = prefs.theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', prefs.theme === 'escuro' ? '#0B0B0C' : '#F6F4EF');
  }, [prefs]);

  // vira o dia à meia-noite (fuso configurado)
  useEffect(() => {
    const t = setInterval(() => setToday(today()), 60_000);
    return () => clearInterval(t);
  }, []);

  const set: PrefsValue['set'] = (k, v) => setPrefs((p) => ({ ...p, [k]: v }));
  return <Ctx.Provider value={{ ...prefs, set, todayDate }}>{children}</Ctx.Provider>;
}
