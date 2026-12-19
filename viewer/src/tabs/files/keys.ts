import { useEffect, useRef } from 'preact/hooks';
import { sectionInView } from '../../router';

/** Do not intercept keys while the user is typing text. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox';
}

/**
  * Keyboard shortcuts of section `tab`: a single listener, which always calls the latest rendered handler
  * (current state); active only when the section is on screen, ignored while typing and with Ctrl / Cmd / Alt.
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
