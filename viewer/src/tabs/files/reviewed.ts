import { useMemo } from 'preact/hooks';
import type { Report } from '../../../../src/types/index.js';
import { usePersistentState } from '../../router';

/** Fichiers marqués « relus », partagés entre le Guide et l'onglet Fichiers (clé liée au commit head). */
export function useReviewed(report: Report) {
  const [list, setList] = usePersistentState<string[]>(`diffboard:reviewed:${report.head.sha}`, []);
  const reviewed = useMemo(() => new Set(Array.isArray(list) ? list : []), [list]);
  const set = (path: string, value: boolean) => {
    if (reviewed.has(path) === value) return;
    const next = new Set(reviewed);
    if (value) next.add(path);
    else next.delete(path);
    setList([...next].sort());
  };
  return { reviewed, set, toggle: (path: string) => set(path, !reviewed.has(path)) };
}
