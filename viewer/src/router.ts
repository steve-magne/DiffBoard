import { useEffect, useState } from 'preact/hooks';

export interface Route {
  tab: string;
  params: URLSearchParams;
}

function parse(): Route {
  const raw = location.hash.replace(/^#\/?/, '');
  const [tab, query = ''] = raw.split('?');
  return { tab: tab || 'overview', params: new URLSearchParams(query) };
}

export function href(tab: string, params?: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) q.set(k, v);
  const s = q.toString();
  return `#/${tab}${s ? `?${s}` : ''}`;
}

export function navigate(tab: string, params?: Record<string, string | undefined>) {
  location.hash = href(tab, params);
}

// Le rapport est une page unique : chaque onglet est une section `#s-<id>` que le menu et les liens `#/<id>` atteignent.
export const sectionId = (tab: string) => `s-${tab}`;

export function scrollToSection(tab: string) {
  const el = document.getElementById(sectionId(tab));
  if (el && !el.previousElementSibling) scrollTo(0, 0); // première section : le haut de la page
  else el?.scrollIntoView({ block: 'start' });
}

/** La section occupe le milieu de la fenêtre : ses raccourcis clavier s'appliquent. */
export function sectionInView(tab: string): boolean {
  const r = document.getElementById(sectionId(tab))?.getBoundingClientRect();
  return !!r && r.top < innerHeight / 2 && r.bottom > innerHeight / 3;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** État persistant par rapport (localStorage), ex. fichiers marqués comme relus. */
export function usePersistentState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* stockage indisponible */
    }
  };
  return [value, set];
}
