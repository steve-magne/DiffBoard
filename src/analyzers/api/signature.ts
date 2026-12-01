import { tr } from '../../i18n.js';
// Does a changed exported signature stay compatible for callers? Lexical comparison of the declaration
// line (see `extractExports`): only adding optional parameters at the end of the list and widening a
// destructuring are judged compatible. ponytail: multi-line signatures, overloads and type changes are
// considered breaking out of caution; real typing
// (tsc, mypy) would settle it.

const FUNCTION_KINDS = new Set(['function', 'def', 'func', 'fn', 'method']);
const OPEN = new Set(['(', '{', '[', '<']);
const CLOSE = new Set([')', '}', ']', '>']);

/** Position of the closing parenthesis matching `open`, or -1. */
function matchParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

function split(sig: string): { head: string; params: string; tail: string } | undefined {
  const open = sig.indexOf('(');
  const close = open < 0 ? -1 : matchParen(sig, open);
  if (close < 0) return undefined;
  return { head: sig.slice(0, open).trim(), params: sig.slice(open + 1, close), tail: sig.slice(close + 1).replace(/[{:]\s*$/, '').trim() };
}

const tokens = (s: string) => s.match(/[\w$]+|=>|[^\s\w$]/g) ?? [];

interface Inserted {
  text: string;
  /** Inserted at the first level of the list (and not inside a destructuring / object type). */
  topLevel: boolean;
  /** Inserted after the last original token. */
  atEnd: boolean;
  /** Nesting depth at the start of the piece. */
  depth: number;
}

/** Pieces of `after` absent from `before`, or undefined if `before` does not appear in order in it. */
function insertions(before: string[], after: string[]): Inserted[] | undefined {
  const out: Inserted[] = [];
  let i = 0;
  let depth = 0;
  let cur: Inserted | undefined;
  for (const t of after) {
    if (i < before.length && t === before[i]) {
      i++;
      cur = undefined;
    } else {
      // A separator at the level where the piece started opens a new piece.
      if (!cur || (depth === cur.depth && (t === ',' || t === ';'))) out.push((cur = { text: '', topLevel: depth === 0, atEnd: i === before.length, depth }));
      cur.text += `${t} `;
    }
    if (OPEN.has(t)) depth++;
    else if (CLOSE.has(t)) depth = Math.max(0, depth - 1);
  }
  return i === before.length ? out : undefined;
}

/** Inserted piece that is safe for an existing caller. */
function optional(piece: string, lang: string): boolean {
  const text = piece.replace(/^[,;]\s*/, '').trim();
  if (!text) return true;
  if (/^\.\s*\.\s*\./.test(text) || (lang === 'python' && text.startsWith('*'))) return true; // ...rest, *args, **kwargs
  if (/(^|[^=!<>])=(?!>)/.test(text)) return true; // default value
  if (lang !== 'typescript' && lang !== 'javascript') return false;
  // TS/JS: optional `b?: T`; bare name = member of a destructuring (`{ a, b }`) without call constraint.
  if (/\?\s*:/.test(text)) return true;
  return !/[:<>[\]()]/.test(text);
}

/** Part of the declaration preceding the parameter list (`export async function f`, `export const f = async`). */
const headOf = (sig: string) => (sig.includes('(') ? sig.slice(0, sig.indexOf('(')) : sig);

/**
  * Readable nature of a signature change, to tell the reviewer what to check in callers.
  * undefined if nothing precise reads on the declaration.
 */
export function signatureNote(name: string, file: string, before: string | undefined, after: string | undefined): string | undefined {
  if (!before || !after || before === after) return undefined;
  const wasAsync = /\basync\b/.test(headOf(before));
  const isAsync = /\basync\b/.test(headOf(after));
  if (!wasAsync && isAsync) {
    // React component (PascalCase name in a .tsx/.jsx) that became asynchronous: Server Component.
    return /^[A-Z]/.test(name) && /\.[jt]sx$/.test(file)
      ? tr('devient un composant asynchrone (Server Component) : il ne peut plus être rendu depuis un composant client', 'becomes an async component (Server Component): it can no longer be rendered from a client component')
      : tr('devient asynchrone : les appelants reçoivent désormais une Promise à attendre (await)', 'becomes async: callers now receive a Promise to await');
  }
  if (wasAsync && !isAsync) return tr('n’est plus asynchrone : vérifiez les appelants qui enchaînent .then() ou .catch()', 'is no longer async: check callers chaining .then() or .catch()');
  const a = split(before);
  const b = split(after);
  if (!a || !b || a.head !== b.head) return undefined;
  if (a.params !== b.params && a.tail === b.tail) return tr('paramètres modifiés : vérifiez les arguments passés par les appelants', 'parameters changed: check the arguments passed by callers');
  if (a.params === b.params && a.tail !== b.tail) return tr('type de retour modifié', 'return type changed');
  return undefined;
}

/**
  * true if `after` accepts every call valid for `before` (optional parameters added at the end of the
  * list, destructuring widened with optional members), false otherwise or if undecidable.
 */
export function isCompatibleSignature(kind: string, lang: string | undefined, before: string | undefined, after: string | undefined): boolean {
  if (!before || !after || !FUNCTION_KINDS.has(kind)) return false;
  if (before === after) return true;
  const a = split(before);
  const b = split(after);
  if (!a || !b || a.head !== b.head || a.tail !== b.tail) return false;
  const added = insertions(tokens(a.params), tokens(b.params));
  if (!added) return false;
  // A parameter inserted in the middle shifts positional arguments.
  return added.every((p) => (!p.topLevel || p.atEnd) && optional(p.text, lang ?? ''));
}
