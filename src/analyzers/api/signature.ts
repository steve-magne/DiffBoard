import { tr } from '../../i18n.js';
// Une signature exportée modifiée reste-t-elle compatible pour les appelants ? Comparaison lexicale de
// la ligne de déclaration (voir `extractExports`) : seuls l'ajout de paramètres optionnels en fin de liste
// et l'élargissement d'un destructuring sont jugés compatibles. ponytail: signatures multilignes,
// surcharges et changements de type sont considérés comme incompatibles par prudence ; un vrai typage
// (tsc, mypy) trancherait.

const FUNCTION_KINDS = new Set(['function', 'def', 'func', 'fn', 'method']);
const OPEN = new Set(['(', '{', '[', '<']);
const CLOSE = new Set([')', '}', ']', '>']);

/** Position de la parenthèse fermante correspondant à `open`, ou -1. */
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
  /** Inséré au premier niveau de la liste (et non dans un destructuring / type objet). */
  topLevel: boolean;
  /** Inséré après le dernier jeton d'origine. */
  atEnd: boolean;
  /** Profondeur d'imbrication au début du morceau. */
  depth: number;
}

/** Morceaux de `after` absents de `before`, ou undefined si `before` n'y figure pas dans l'ordre. */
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
      // Un séparateur au niveau où le morceau a commencé ouvre un nouveau morceau.
      if (!cur || (depth === cur.depth && (t === ',' || t === ';'))) out.push((cur = { text: '', topLevel: depth === 0, atEnd: i === before.length, depth }));
      cur.text += `${t} `;
    }
    if (OPEN.has(t)) depth++;
    else if (CLOSE.has(t)) depth = Math.max(0, depth - 1);
  }
  return i === before.length ? out : undefined;
}

/** Morceau inséré sans risque pour un appelant existant. */
function optional(piece: string, lang: string): boolean {
  const text = piece.replace(/^[,;]\s*/, '').trim();
  if (!text) return true;
  if (/^\.\s*\.\s*\./.test(text) || (lang === 'python' && text.startsWith('*'))) return true; // ...rest, *args, **kwargs
  if (/(^|[^=!<>])=(?!>)/.test(text)) return true; // valeur par défaut
  if (lang !== 'typescript' && lang !== 'javascript') return false;
  // TS/JS : `b?: T` optionnel ; nom nu = membre d'un destructuring (`{ a, b }`) sans contrainte d'appel.
  if (/\?\s*:/.test(text)) return true;
  return !/[:<>[\]()]/.test(text);
}

/** Partie de la déclaration qui précède la liste de paramètres (`export async function f`, `export const f = async`). */
const headOf = (sig: string) => (sig.includes('(') ? sig.slice(0, sig.indexOf('(')) : sig);

/**
 * Nature lisible d'une modification de signature, pour dire au relecteur quoi vérifier chez les appelants.
 * undefined si rien de précis ne se lit sur la déclaration.
 */
export function signatureNote(name: string, file: string, before: string | undefined, after: string | undefined): string | undefined {
  if (!before || !after || before === after) return undefined;
  const wasAsync = /\basync\b/.test(headOf(before));
  const isAsync = /\basync\b/.test(headOf(after));
  if (!wasAsync && isAsync) {
    // Composant React (nom en PascalCase dans un .tsx/.jsx) devenu asynchrone : Server Component.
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
 * true si `after` accepte tous les appels valides pour `before` (paramètres optionnels ajoutés en fin
 * de liste, destructuring élargi de membres optionnels), false sinon ou si l'on ne sait pas conclure.
 */
export function isCompatibleSignature(kind: string, lang: string | undefined, before: string | undefined, after: string | undefined): boolean {
  if (!before || !after || !FUNCTION_KINDS.has(kind)) return false;
  if (before === after) return true;
  const a = split(before);
  const b = split(after);
  if (!a || !b || a.head !== b.head || a.tail !== b.tail) return false;
  const added = insertions(tokens(a.params), tokens(b.params));
  if (!added) return false;
  // Un paramètre inséré au milieu décale les arguments positionnels.
  return added.every((p) => (!p.topLevel || p.atEnd) && optional(p.text, lang ?? ''));
}
