import { useMemo } from 'preact/hooks';
import type { Report } from '../../../../src/types/index.js';
import { usePersistentState } from '../../router';

/** Files marked “reviewed”, shared between the Guide and the Files tab (key tied to the head commit). */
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
