import { useEffect, useState } from 'react';

export type Route = 'inicio' | 'transacoes' | 'contas' | 'freelances' | 'planejamento' | 'config';
export const ROUTES: Route[] = ['inicio', 'transacoes', 'contas', 'freelances', 'planejamento', 'config'];

function parse(): { route: Route; params: URLSearchParams } {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const route = (ROUTES.includes(path as Route) ? path : 'inicio') as Route;
  return { route, params: new URLSearchParams(qs ?? '') };
}

export function useRoute() {
  const [state, setState] = useState(parse);
  useEffect(() => {
    const on = () => { setState(parse()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return state;
}

export function go(route: Route, params?: Record<string, string>) {
  const qs = params ? `?${new URLSearchParams(params)}` : '';
  location.hash = `/${route}${qs}`;
}
