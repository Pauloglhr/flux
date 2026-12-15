import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

export type Route = 'inicio' | 'transacoes' | 'contas' | 'freelances' | 'planejamento' | 'config';
export const ROUTES: Route[] = ['inicio', 'transacoes', 'contas', 'freelances', 'planejamento', 'config'];

/** Ordem visual da navegação inferior (mobile): define a direção do deslize. */
const ORDER: Record<Route, number> = { inicio: 0, transacoes: 1, planejamento: 2, contas: 3, freelances: 4, config: 5 };

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };

/** View Transitions: Chrome/Edge 111+, Safari 18+. Em outros navegadores entra o fade de fallback (CSS). */
export const supportsViewTransitions = typeof document !== 'undefined' && 'startViewTransition' in document;

function parse(): { route: Route; params: URLSearchParams } {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const route = (ROUTES.includes(path as Route) ? path : 'inicio') as Route;
  return { route, params: new URLSearchParams(qs ?? '') };
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function useRoute() {
  const [state, setState] = useState(parse);
  useEffect(() => {
    let current = state.route;
    const on = () => {
      const next = parse();
      const apply = () => {
        flushSync(() => setState(next));
        window.scrollTo(0, 0);
      };
      const doc = document as ViewTransitionDoc;
      // Só anima ao trocar de módulo; mudança de filtro dentro do mesmo módulo é instantânea.
      if (next.route === current || !doc.startViewTransition || reducedMotion() || document.querySelector('.overlay')) {
        current = next.route;
        apply();
        return;
      }
      document.documentElement.dataset.navDir = ORDER[next.route] >= ORDER[current] ? 'forward' : 'back';
      current = next.route;
      const t = doc.startViewTransition(apply);
      t.finished.finally(() => { delete document.documentElement.dataset.navDir; });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

export function go(route: Route, params?: Record<string, string>) {
  const qs = params ? `?${new URLSearchParams(params)}` : '';
  location.hash = `/${route}${qs}`;
}
