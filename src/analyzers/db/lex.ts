// Lexical tools shared by the migration parsers (SQL, Ruby, Python, JS/TS).
// ponytail: lexical analysis (no AST) — enough for migration code, usually very regular;
// a real per-language parser would be the way if exotic cases come up.

export type Lang = 'sql' | 'js' | 'py' | 'rb';

const QUOTES: Record<Lang, string> = { sql: `'"\``, js: `'"\``, py: `'"`, rb: `'"` };
const CLOSE: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

export const isQuote = (c: string, lang: Lang) => QUOTES[lang].includes(c);

/** Index right after the string literal starting at `i`. */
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

/** Index of the finished comment (or -1 if `i` does not open a comment). */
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

/** Index of the closing character matching the `(`, `[` or `{` opening at `i` (s.length if absent). */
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

/** Replaces comments with spaces (line breaks are kept: indexes and lines remain valid). */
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
    // Ruby: `#` in `#{…}` only appears inside strings (already skipped).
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

/** Splits on the top-level separator (outside strings, parentheses, brackets, braces). */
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

/** Content of a sequence of string literals (`'a'`, `"b" "c"`, `'a' + 'b'`, `:sym`, `r"…"`), else undefined. */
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

/** Simple value of an argument: string, symbol, boolean, number or nil/None/null → raw text otherwise. */
export function scalar(raw: string | undefined, lang: Lang): string | undefined {
  if (raw === undefined) return undefined;
  const lit = literal(raw, lang);
  return lit ?? raw.trim();
}

export const isTrue = (raw: string | undefined) => raw !== undefined && /^(true|True)$/.test(raw.trim());
export const isNullish = (raw: string | undefined) => raw === undefined || /^(nil|None|null|undefined)$/.test(raw.trim());

/** Literal list `[a, b]` / `(a, b)` / `%w[a b]` → items (literals resolved). A lone scalar → [scalar]. */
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
  /** Named arguments (raw text of the value). */
  kw: Record<string, string>;
}

/** Arguments of a call: `a, b, key: v` (Ruby), `a, key=v` (Python), `a, { key: v }` (JS: the object stays positional). */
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

/** Properties of a JS object literal `{ a: 1, 'b': x }` (raw text of values). */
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

/** Index of the first top-level `ch` (-1 if absent). */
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
  /** Text between the parentheses. */
  args: string;
  index: number;
  /** Index right after the closing parenthesis. */
  end: number;
  line: number;
}

/**
  * `name(…)` calls whose name matches `pattern` (group 1 = name). The pattern must end right before the opening
  * parenthesis (spaces tolerated).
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

/** Function index → line number (1-based), by binary search. */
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
  * “Up” part of a migration file: from the `up` marker to the `down` marker.
  * Reversible migrations also describe the rollback, which must be neither replayed nor flagged.
  * The removed text is replaced with spaces to keep line numbers.
 */
export function upSection(text: string, up: RegExp | undefined, down: RegExp): string {
  const d = down.exec(text);
  if (!d) return text;
  const u = up?.exec(text);
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  if (u && u.index > d.index) return blank(text.slice(0, u.index)) + text.slice(u.index);
  return text.slice(0, d.index) + blank(text.slice(d.index));
}
