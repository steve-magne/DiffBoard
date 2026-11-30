// Outils lexicaux partagés par les parseurs de migrations (SQL, Ruby, Python, JS/TS).
// ponytail: analyse lexicale (pas d'AST) — suffisante pour du code de migration, généralement
// très régulier ; un vrai parseur par langage serait la piste si des cas exotiques remontent.

export type Lang = 'sql' | 'js' | 'py' | 'rb';

const QUOTES: Record<Lang, string> = { sql: `'"\``, js: `'"\``, py: `'"`, rb: `'"` };
const CLOSE: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

export const isQuote = (c: string, lang: Lang) => QUOTES[lang].includes(c);

/** Index juste après la chaîne littérale qui commence en `i`. */
export function skipString(s: string, i: number, lang: Lang, backslash = lang !== 'sql'): number {
  const q = s[i];
  if (lang === 'py' && s.startsWith(q.repeat(3), i)) {
    const end = s.indexOf(q.repeat(3), i + 3);
    return end < 0 ? s.length : end + 3;
  }
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\' && backslash) {
      j += 2;
      continue;
    }
    if (c === q) {
      if (lang === 'sql' && s[j + 1] === q) {
        j += 2;
        continue;
      }
      return j + 1;
    }
    if (lang === 'js' && q === '`' && c === '$' && s[j + 1] === '{') {
      j = matching(s, j + 1, lang) + 1;
      continue;
    }
    j++;
  }
  return s.length;
}

/** Index du commentaire terminé (ou -1 si `i` n'ouvre pas de commentaire). */
function skipComment(s: string, i: number, lang: Lang): number {
  const c = s[i];
  const d = s[i + 1];
  const eol = () => {
    const e = s.indexOf('\n', i);
    return e < 0 ? s.length : e;
  };
  if ((lang === 'py' || lang === 'rb') && c === '#') return eol();
  if (lang === 'sql' && c === '-' && d === '-') return eol();
  if ((lang === 'js' || lang === 'sql') && c === '/' && d === '*') {
    const e = s.indexOf('*/', i + 2);
    return e < 0 ? s.length : e + 2;
  }
  if (lang === 'js' && c === '/' && d === '/') return eol();
  return -1;
}

/** Index du caractère fermant qui correspond à l'ouvrant `(`, `[` ou `{` situé en `i` (s.length si absent). */
export function matching(s: string, i: number, lang: Lang): number {
  const stack = [CLOSE[s[i]]];
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (isQuote(c, lang)) {
      j = skipString(s, j, lang);
      continue;
    }
    const k = skipComment(s, j, lang);
    if (k >= 0) {
      j = k;
      continue;
    }
    if (CLOSE[c]) stack.push(CLOSE[c]);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return j;
    }
    j++;
  }
  return s.length;
}

/** Remplace les commentaires par des espaces (les sauts de ligne sont conservés : index et lignes restent valides). */
export function stripComments(s: string, lang: Lang): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isQuote(c, lang)) {
      const e = skipString(s, i, lang);
      out += s.slice(i, e);
      i = e;
      continue;
    }
    // Ruby : `#` dans `#{…}` n'apparaît que dans les chaînes (déjà sautées).
    const k = skipComment(s, i, lang);
    if (k >= 0) {
      out += s.slice(i, k).replace(/[^\n]/g, ' ');
      i = k;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Découpe au séparateur de premier niveau (hors chaînes, parenthèses, crochets, accolades). */
export function splitTop(s: string, lang: Lang, sep = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isQuote(c, lang)) {
      i = skipString(s, i, lang);
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === sep && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Contenu d'une suite de littéraux chaîne (`'a'`, `"b" "c"`, `'a' + 'b'`, `:sym`, `r"…"`), sinon undefined. */
export function literal(raw: string | undefined, lang: Lang): string | undefined {
  if (raw === undefined) return undefined;
  let s = raw.trim();
  if (lang === 'rb') {
    const sym = /^:(\w+[?!]?)$/.exec(s);
    if (sym) return sym[1];
    const pct = /^%[qQ]?([({[<|!])([\s\S]*)$/.exec(s);
    if (pct) return pct[2].slice(0, -1);
  }
  let out = '';
  let found = false;
  while (s) {
    if (lang === 'py') s = s.replace(/^[rRbBuUfF]{1,2}(?=['"])/, '');
    if (!s || !isQuote(s[0], lang)) return undefined;
    const end = skipString(s, 0, lang);
    const triple = lang === 'py' && s.startsWith(s[0].repeat(3));
    const body = triple ? s.slice(3, end - 3) : s.slice(1, end - 1);
    out += unescape(body, s[0], lang);
    found = true;
    s = s.slice(end).trim();
    if (s.startsWith('+')) s = s.slice(1).trim();
  }
  return found ? out : undefined;
}

function unescape(body: string, q: string, lang: Lang): string {
  if (lang === 'sql') return body.replace(new RegExp(q + q, 'g'), q);
  return body.replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

/** Valeur simple d'un argument : chaîne, symbole, booléen, nombre ou nil/None/null → texte brut sinon. */
export function scalar(raw: string | undefined, lang: Lang): string | undefined {
  if (raw === undefined) return undefined;
  const lit = literal(raw, lang);
  return lit ?? raw.trim();
}

export const isTrue = (raw: string | undefined) => raw !== undefined && /^(true|True)$/.test(raw.trim());
export const isNullish = (raw: string | undefined) => raw === undefined || /^(nil|None|null|undefined)$/.test(raw.trim());

/** Liste littérale `[a, b]` / `(a, b)` / `%w[a b]` → éléments (littéraux résolus). Un scalaire seul → [scalaire]. */
export function list(raw: string | undefined, lang: Lang): string[] {
  if (raw === undefined) return [];
  const s = raw.trim();
  const w = /^%[wi][[({<]([\s\S]*)[\])}>]$/.exec(s);
  if (w) return w[1].split(/\s+/).filter(Boolean);
  if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('(') && s.endsWith(')'))) {
    return splitTop(s.slice(1, -1), lang).map((x) => scalar(x, lang)!).filter(Boolean);
  }
  const one = scalar(s, lang);
  return one ? [one] : [];
}

export interface Args {
  /** Arguments positionnels (texte brut). */
  pos: string[];
  /** Arguments nommés (texte brut de la valeur). */
  kw: Record<string, string>;
}

/** Arguments d'un appel : `a, b, key: v` (Ruby), `a, key=v` (Python), `a, { key: v }` (JS : l'objet reste positionnel). */
export function parseArgs(s: string, lang: Lang): Args {
  const pos: string[] = [];
  const kw: Record<string, string> = {};
  const re =
    lang === 'py'
      ? /^(\w+)\s*=(?!=)\s*([\s\S]*)$/
      : lang === 'rb'
        ? /^["']?:?(\w+)["']?\s*(?::(?!:)|=>)\s*([\s\S]*)$/
        : undefined;
  for (const part of splitTop(s, lang)) {
    const m = re?.exec(part);
    if (m) kw[m[1]] = m[2].trim();
    else pos.push(part);
  }
  return { pos, kw };
}

/** Propriétés d'un objet littéral JS `{ a: 1, 'b': x }` (texte brut des valeurs). */
export function jsObject(raw: string | undefined): Record<string, string> | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s.startsWith('{')) return undefined;
  const end = matching(s, 0, 'js');
  const out: Record<string, string> = {};
  for (const part of splitTop(s.slice(1, end), 'js')) {
    const colon = topIndex(part, ':', 'js');
    if (colon < 0) continue;
    const key = literal(part.slice(0, colon), 'js') ?? part.slice(0, colon).trim();
    out[key] = part.slice(colon + 1).trim();
  }
  return out;
}

/** Index du premier `ch` de premier niveau (-1 si absent). */
export function topIndex(s: string, ch: string, lang: Lang): number {
  let depth = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isQuote(c, lang)) {
      i = skipString(s, i, lang);
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ch && depth === 0) return i;
    i++;
  }
  return -1;
}

export interface Call {
  name: string;
  /** Texte entre les parenthèses. */
  args: string;
  index: number;
  /** Index juste après la parenthèse fermante. */
  end: number;
  line: number;
}

/**
 * Appels `nom(…)` dont le nom correspond à `pattern` (groupe 1 = nom). Le motif doit se terminer juste avant
 * la parenthèse ouvrante (espaces tolérés).
 */
export function findCalls(text: string, pattern: RegExp, lang: Lang, lineOf = lineIndex(text)): Call[] {
  const re = new RegExp(`${pattern.source}\\s*\\(`, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  const calls: Call[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const close = matching(text, open, lang);
    calls.push({ name: m[1], args: text.slice(open + 1, close), index: m.index, end: close + 1, line: lineOf(m.index) });
    re.lastIndex = open + 1;
  }
  return calls;
}

/** Fonction index → numéro de ligne (1-based), par recherche dichotomique. */
export function lineIndex(text: string): (index: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (index: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * Partie « montante » d'un fichier de migration : du marqueur `up` jusqu'au marqueur `down`.
 * Les migrations réversibles décrivent aussi le retour arrière, qu'il ne faut ni rejouer ni signaler.
 * Le texte retiré est remplacé par des espaces pour conserver les numéros de ligne.
 */
export function upSection(text: string, up: RegExp | undefined, down: RegExp): string {
  const d = down.exec(text);
  if (!d) return text;
  const u = up?.exec(text);
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  if (u && u.index > d.index) return blank(text.slice(0, u.index)) + text.slice(u.index);
  return text.slice(0, d.index) + blank(text.slice(d.index));
}
