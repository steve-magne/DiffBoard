import { useEffect, useRef } from 'preact/hooks';
import { sectionInView } from '../../router';

/** Ne pas intercepter les touches quand l'utilisateur saisit du texte. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox';
}

/**
 * Raccourcis clavier de la section `tab` : un seul écouteur, qui appelle toujours le dernier gestionnaire rendu
 * (état courant) ; actifs seulement quand la section est à l'écran, ignorés pendant la saisie et avec Ctrl / Cmd / Alt.
 */
export function useShortcuts(tab: string, handler: (e: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || !sectionInView(tab)) return;
      ref.current(e);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
}
