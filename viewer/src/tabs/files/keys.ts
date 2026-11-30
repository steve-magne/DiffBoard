import { useEffect, useRef } from 'preact/hooks';

/** Ne pas intercepter les touches quand l'utilisateur saisit du texte. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox';
}

/**
 * Raccourcis clavier globaux de l'onglet : un seul écouteur, qui appelle toujours le dernier gestionnaire rendu
 * (état courant) ; ignorés pendant la saisie et avec Ctrl / Cmd / Alt.
 */
export function useShortcuts(handler: (e: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      ref.current(e);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
}
