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
