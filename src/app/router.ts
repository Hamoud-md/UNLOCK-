import { useEffect, useState } from 'react';

export type Route = { view: 'landing' } | { view: 'tour' } | { view: 'auth' } | { view: 'home' } | { view: 'studio' | 'universe' | 'lab' | 'plan' };

export function parse(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'auth') return { view: 'auth' };
  if (h === 'tour' || h === 'tour/') return { view: 'tour' };
  if (h === 'app' || h === 'app/') return { view: 'home' };
  const m = /^app\/(studio|universe|lab|plan)/.exec(h);
  if (m) return { view: m[1] as 'studio' };
  return { view: 'landing' };
}

export function href(r: Route): string {
  if (r.view === 'landing') return '#/';
  if (r.view === 'auth') return '#/auth';
  if (r.view === 'tour') return '#/tour';
  if (r.view === 'home') return '#/app';
  return `#/app/${r.view}`;
}

export function go(r: Route) {
  window.location.hash = href(r);
}

export function useRoute(): Route {
  const [r, setR] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => {
      setR(parse(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
