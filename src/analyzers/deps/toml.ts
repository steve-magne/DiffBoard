// Lecteur TOML minimal, juste assez pour les manifestes (pyproject.toml, Cargo.toml, Pipfile,
// gradle/libs.versions.toml). ponytail: pas de chaînes multilignes, de dates ni de tableaux de tables
// imbriqués ; passer à une vraie bibliothèque TOML si un manifeste réel est mal lu.

export type TomlValue = string | number | boolean | string[] | { [key: string]: TomlValue };

export interface TomlEntry {
  value: TomlValue;
  line: number;
}

/** Section (`[a.b]`) → clé → valeur. La racine est la section `''`. */
export type TomlDoc = Map<string, Map<string, TomlEntry>>;

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/s, '$1').replace(/^'(.*)'$/s, '$1');

/** Retire le commentaire `#` d'une ligne en respectant les chaînes. */
function stripComment(line: string): string {
  return line.replace(/("(?:\\.|[^"\\])*"|'[^']*')|#.*$/g, (_m, str: string | undefined) => str ?? '');
}

/** Profondeur de crochets/accolades restant ouverte (hors chaînes). */
function openDepth(text: string): number {
  let depth = 0;
  for (const ch of text.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '')) {
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
  }
  return depth;
}

/** Découpe sur les virgules de premier niveau. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

export function parseValue(raw: string): TomlValue {
  const v = raw.trim();
  if (v.startsWith('[')) {
    // Seuls les éléments chaînes nous intéressent (`{ include-group = "x" }` est ignoré).
    return splitTop(v.slice(1, v.lastIndexOf(']')))
      .map((s) => s.trim())
      .filter((s) => /^["']/.test(s))
      .map(unquote);
  }
  if (v.startsWith('{')) {
    const table: { [key: string]: TomlValue } = {};
    for (const part of splitTop(v.slice(1, v.lastIndexOf('}')))) {
      const eq = part.indexOf('=');
      if (eq > 0) table[unquote(part.slice(0, eq))] = parseValue(part.slice(eq + 1));
    }
    return table;
  }
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^[+-]?\d+(\.\d+)?$/.test(v)) return Number(v);
  return unquote(v);
}

export function parseToml(text: string): TomlDoc {
  const doc: TomlDoc = new Map([['', new Map()]]);
  let section = doc.get('')!;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = stripComment(lines[i]).trim();
    if (!line) continue;
    const header = line.match(/^\[\[?\s*([^\]]+?)\s*\]\]?$/);
    if (header) {
      // [target.'cfg(unix)'.dependencies] → target.cfg(unix).dependencies
      const name = header[1].replace(/\s*\.\s*/g, '.').replace(/["']/g, '');
      if (!doc.has(name)) doc.set(name, new Map());
      section = doc.get(name)!;
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const rawKey = line.slice(0, eq).trim();
    let value = line.slice(eq + 1);
    const start = i;
    // Tableaux / tables en ligne sur plusieurs lignes.
    while (openDepth(value) > 0 && i + 1 < lines.length) value += '\n' + stripComment(lines[++i]);
    // Clé pointée (`serde.workspace = true`, `anyhow.version = "1"`) : équivaut à `serde = { workspace = true }`.
    // Le point d'une clé entre guillemets (`"zope.interface" = "5"`) ne compte pas.
    const dotted = rawKey.match(/^("[^"]*"|'[^']*'|[\w-]+)\s*\.\s*(.+)$/);
    if (dotted) {
      const key = unquote(dotted[1]);
      const prev = section.get(key);
      const table = prev && prev.value && typeof prev.value === 'object' && !Array.isArray(prev.value) ? prev.value : {};
      table[dotted[2].replace(/\s*\.\s*/g, '.').replace(/["']/g, '')] = parseValue(value);
      section.set(key, { value: table, line: prev?.line ?? start + 1 });
      continue;
    }
    section.set(unquote(rawKey), { value: parseValue(value), line: start + 1 });
  }
  return doc;
}

/**
 * Entrées d'une table de dépendances, y compris la forme « sous-table » :
 * `[dependencies.serde]` + `version = "1"` équivaut à `serde = { version = "1" }`.
 */
export function tableEntries(doc: TomlDoc, name: string): [string, TomlEntry][] {
  const out: [string, TomlEntry][] = [...(doc.get(name) ?? [])];
  for (const [section, entries] of doc) {
    if (!section.startsWith(name + '.')) continue;
    const dep = section.slice(name.length + 1);
    if (dep.includes('.')) continue;
    const table: { [key: string]: TomlValue } = {};
    let line = 0;
    for (const [k, e] of entries) {
      table[k] = e.value;
      line ||= e.line - 1;
    }
    out.push([dep, { value: table, line }]);
  }
  return out;
}
