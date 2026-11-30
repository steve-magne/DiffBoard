import { upSection } from './lex.js';
import { makeOp, qualified, cleanIdent, type ColumnDef, type FkDef, type IndexDef, type SchemaOp } from './model.js';

// Parseur SQL des migrations (PostgreSQL, MySQL, SQLite usuels) : découpage en instructions, puis
// lecture des instructions DDL / DML qui changent le schéma ou les données.
// ponytail: parseur à jetons, pas de grammaire complète ; les instructions non reconnues sont ignorées
// (ou signalées en `raw`). Piste : brancher pg-query / sql-parser si des cas exotiques remontent.

export interface SqlStatement {
  /** Texte d'origine. */
  text: string;
  /** Même texte, commentaires remplacés par des espaces (index identiques). */
  code: string;
  /** Ligne (1-based) du début de l'instruction. */
  line: number;
}

const TRIGGER_LIKE = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:DEFINER\s*=\s*\S+\s+)?(?:TRIGGER|PROCEDURE|FUNCTION|EVENT)\b/i;

function dollarTag(s: string, i: number): string | undefined {
  if (s[i] !== '$' || /[\w$]/.test(s[i - 1] ?? '')) return undefined;
  const m = /^\$(?:[A-Za-z_][\w]*)?\$/.exec(s.slice(i, i + 64));
  return m?.[0];
}

/**
 * Découpe un script SQL en instructions : chaînes ('…', E'…'), identifiants ("…", `…`), dollar-quoting
 * ($$…$$, $tag$…$tag$), commentaires (`--`, `#`, blocs imbriqués), `DELIMITER` (client MySQL) et blocs
 * BEGIN … END des déclencheurs sans dollar-quoting.
 */
export function splitSql(sql: string): SqlStatement[] {
  const mysqlish = /`/.test(sql) || /\bENGINE\s*=|\bAUTO_INCREMENT\b|^\s*DELIMITER\s/im.test(sql);
  const out: SqlStatement[] = [];
  const code: string[] = [];
  // Même texte que `code`, chaînes et corps $$…$$ blanchis en plus : sert à compter BEGIN / END.
  const bare: string[] = [];
  let delimiter = ';';
  let start = 0;
  let i = 0;
  let line = 1;
  let startLine = 1;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) code[k] = bare[k] = sql[k] === '\n' ? '\n' : ' ';
  };
  const push = (end: number) => {
    const text = sql.slice(start, end);
    const c = code.slice(start, end).join('');
    const lead = c.search(/\S/);
    if (lead >= 0) {
      const lineOffset = (text.slice(0, lead).match(/\n/g) ?? []).length;
      const trimmedEnd = c.trimEnd().length;
      out.push({ text: text.slice(lead, trimmedEnd).trim(), code: c.slice(lead, trimmedEnd), line: startLine + lineOffset });
    }
  };
  const advance = (to: number) => {
    for (let k = i; k < to && k < sql.length; k++) {
      code[k] = bare[k] = sql[k];
      if (sql[k] === '\n') line++;
    }
    i = to;
  };
  /** Avance sur une chaîne ou un corps dollar-quoté : gardé dans `code`, blanchi dans `bare`. */
  const advanceQuoted = (to: number) => {
    const from = i;
    advance(to);
    for (let k = from; k < i; k++) bare[k] = ' ';
  };

  while (i < sql.length) {
    const c = sql[i];
    // DELIMITER en début de ligne (scripts du client mysql).
    if ((i === 0 || sql[i - 1] === '\n') && /^DELIMITER[ \t]+\S+/i.test(sql.slice(i, i + 40))) {
      const eol = sql.indexOf('\n', i);
      const end = eol < 0 ? sql.length : eol;
      push(i);
      delimiter = sql.slice(i, end).trim().split(/\s+/)[1];
      blank(i, end);
      i = end;
      start = i;
      startLine = line;
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      const eol = sql.indexOf('\n', i);
      const end = eol < 0 ? sql.length : eol;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '#' && mysqlish) {
      const eol = sql.indexOf('\n', i);
      const end = eol < 0 ? sql.length : eol;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < sql.length && depth) {
        if (sql[j] === '/' && sql[j + 1] === '*') (depth++, (j += 2));
        else if (sql[j] === '*' && sql[j + 1] === '/') (depth--, (j += 2));
        else j++;
      }
      for (let k = i; k < j; k++) if (sql[k] === '\n') line++;
      blank(i, j);
      i = j;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const backslash = c === "'" && (mysqlish || /[eE]/.test(sql[i - 1] ?? '') && !/\w/.test(sql[i - 2] ?? ''));
      let j = i + 1;
      while (j < sql.length) {
        if (backslash && sql[j] === '\\') j += 2;
        else if (sql[j] === c) {
          if (sql[j + 1] === c) j += 2;
          else break;
        } else j++;
      }
      advanceQuoted(Math.min(sql.length, j + 1));
      continue;
    }
    const tag = c === '$' ? dollarTag(sql, i) : undefined;
    if (tag) {
      const end = sql.indexOf(tag, i + tag.length);
      advanceQuoted(end < 0 ? sql.length : end + tag.length);
      continue;
    }
    if (sql.startsWith(delimiter, i)) {
      // Hors chaînes, commentaires et corps $$…$$ (déjà délimités) : seuls comptent les blocs nus.
      const so = bare.slice(start, i).join('');
      if (delimiter === ';' && TRIGGER_LIKE.test(so)) {
        // Bloc BEGIN … END : on ne coupe qu'une fois le END final atteint. `END CASE` ferme un CASE
        // sans en ouvrir un ; `END IF` / `END LOOP`… ferment des blocs que l'on ne compte pas.
        const opened = (so.match(/\b(BEGIN|CASE)\b/gi) ?? []).length - (so.match(/\bEND\s+CASE\b/gi) ?? []).length;
        const closed = (so.match(/\bEND\b(?!\s+(?:IF|LOOP|WHILE|REPEAT)\b)/gi) ?? []).length;
        if (opened > closed) {
          advance(i + 1);
          continue;
        }
      }
      push(i);
      blank(i, i + delimiter.length);
      i += delimiter.length;
      start = i;
      startLine = line;
      continue;
    }
    advance(i + 1);
  }
  push(sql.length);
  return out;
}

// ───────────── Jetons ─────────────

type TokType = 'word' | 'quoted' | 'str' | 'num' | 'punct';

interface Tok {
  t: TokType;
  v: string;
  start: number;
  end: number;
}

function tokenize(s: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const start = i;
    if (/[A-Za-z_À-￿]/.test(c)) {
      while (i < s.length && /[\w$À-￿]/.test(s[i])) i++;
      // Préfixe de chaîne E'…', N'…', B'…', X'…'.
      if (s[i] === "'" && /^[EeNnBbXxUu]$/.test(s.slice(start, i))) continue;
      toks.push({ t: 'word', v: s.slice(start, i), start, end: i });
      continue;
    }
    if (c === '"' || c === '`' || c === "'") {
      let j = i + 1;
      while (j < s.length) {
        if (c === "'" && s[j] === '\\') j += 2;
        else if (s[j] === c) {
          if (s[j + 1] === c) j += 2;
          else break;
        } else j++;
      }
      i = Math.min(s.length, j + 1);
      toks.push({ t: c === "'" ? 'str' : 'quoted', v: s.slice(start, i), start, end: i });
      continue;
    }
    const tag = c === '$' ? dollarTag(s, i) : undefined;
    if (tag) {
      const end = s.indexOf(tag, i + tag.length);
      i = end < 0 ? s.length : end + tag.length;
      toks.push({ t: 'str', v: s.slice(start, i), start, end: i });
      continue;
    }
    if (/[0-9]/.test(c)) {
      while (i < s.length && /[\w.]/.test(s[i])) i++;
      toks.push({ t: 'num', v: s.slice(start, i), start, end: i });
      continue;
    }
    if (c === ':' && s[i + 1] === ':') {
      toks.push({ t: 'punct', v: '::', start, end: i + 2 });
      i += 2;
      continue;
    }
    toks.push({ t: 'punct', v: c, start, end: i + 1 });
    i++;
  }
  return toks;
}

const isWord = (tok: Tok | undefined, ...words: string[]) =>
  !!tok && tok.t === 'word' && (words.length === 0 || words.includes(tok.v.toUpperCase()));
const isIdent = (tok: Tok | undefined) => !!tok && (tok.t === 'word' || tok.t === 'quoted');

/** Curseur sur une suite de jetons (un fragment d'instruction). */
class Cursor {
  i = 0;
  constructor(
    readonly toks: Tok[],
    readonly src: string,
  ) {}
  get done() {
    return this.i >= this.toks.length;
  }
  peek(k = 0): Tok | undefined {
    return this.toks[this.i + k];
  }
  is(...words: string[]) {
    return isWord(this.peek(), ...words);
  }
  /** Consomme la suite de mots-clés si elle est présente. */
  accept(...words: string[]): boolean {
    for (let k = 0; k < words.length; k++) if (!isWord(this.peek(k), words[k])) return false;
    this.i += words.length;
    return true;
  }
  next(): Tok | undefined {
    return this.toks[this.i++];
  }
  /** Nom éventuellement qualifié (`schema.table`, `"x"."y"`). */
  name(): string | undefined {
    if (!isIdent(this.peek())) return undefined;
    const from = this.peek()!.start;
    let to = this.next()!.end;
    while (this.peek()?.v === '.' && isIdent(this.peek(1))) {
      this.i++;
      to = this.next()!.end;
    }
    return qualified(this.src.slice(from, to));
  }
  /** Groupe parenthésé à la position courante → éléments séparés par des virgules de premier niveau. */
  group(): Tok[][] | undefined {
    if (this.peek()?.v !== '(') return undefined;
    const items: Tok[][] = [[]];
    let depth = 0;
    while (!this.done) {
      const tok = this.next()!;
      if (tok.v === '(') {
        if (depth++ === 0) continue;
      } else if (tok.v === ')') {
        if (--depth === 0) break;
      } else if (tok.v === ',' && depth === 1) {
        items.push([]);
        continue;
      }
      items[items.length - 1].push(tok);
    }
    return items.filter((x) => x.length);
  }
  /** Saute un groupe parenthésé éventuel. */
  skipGroup() {
    if (this.peek()?.v === '(') this.group();
  }
  rest(): Tok[] {
    return this.toks.slice(this.i);
  }
  text(toks: Tok[] = this.rest()): string {
    return toks.length ? compact(this.src.slice(toks[0].start, toks[toks.length - 1].end)) : '';
  }
}

const compact = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Libellé court d'une instruction hors tables : `CREATE EXTENSION pgcrypto`, `CREATE VIEW v`. */
const rawLabel = (stmt: string) => {
  const head = stmt.split(/\s+AS\s+|\(|\s+BEGIN\b|\s+RETURNS\b/i)[0].trim();
  return head.length > 100 ? `${head.slice(0, 99)}…` : head;
};

/** Découpe une suite de jetons aux virgules de premier niveau. */
function splitTokens(toks: Tok[]): Tok[][] {
  const parts: Tok[][] = [[]];
  let depth = 0;
  for (const tok of toks) {
    if (tok.v === '(') depth++;
    else if (tok.v === ')') depth--;
    else if (tok.v === ',' && depth === 0) {
      parts.push([]);
      continue;
    }
    parts[parts.length - 1].push(tok);
  }
  return parts.filter((p) => p.length);
}

/** Le mot-clé apparaît-il au premier niveau (hors parenthèses) ? */
function topLevelWord(toks: Tok[], word: string): boolean {
  let depth = 0;
  for (const tok of toks) {
    if (tok.v === '(') depth++;
    else if (tok.v === ')') depth--;
    else if (depth === 0 && isWord(tok, word)) return true;
  }
  return false;
}

/** Colonnes d'une liste `(a, b DESC, lower(c))` : identifiants nettoyés, expressions compactées. */
function columnList(items: Tok[][] | undefined, src: string): string[] {
  return (items ?? []).map((toks) => {
    if (isIdent(toks[0]) && (toks.length === 1 || isWord(toks[1], 'ASC', 'DESC', 'NULLS', 'COLLATE') || (toks[1].t === 'word' && toks[1].v.includes('_ops')))) {
      return cleanIdent(toks[0].v);
    }
    if (isIdent(toks[0]) && toks[1]?.v === '(' && toks.length <= 3 && /^\d+$/.test(toks[2]?.v ?? '')) return cleanIdent(toks[0].v); // MySQL : col(10)
    return compact(src.slice(toks[0].start, toks[toks.length - 1].end));
  });
}

// ───────────── Colonnes et contraintes ─────────────

const TYPE_STOP = new Set([
  'CONSTRAINT', 'NOT', 'NULL', 'DEFAULT', 'PRIMARY', 'REFERENCES', 'UNIQUE', 'CHECK', 'COLLATE', 'GENERATED', 'AUTO_INCREMENT',
  'AUTOINCREMENT', 'COMMENT', 'IDENTITY', 'CHARSET', 'ON', 'AS', 'VISIBLE', 'INVISIBLE', 'KEY', 'USING', 'FIRST', 'AFTER',
]);
const DEFAULT_STOP = new Set(['CONSTRAINT', 'NOT', 'NULL', 'PRIMARY', 'REFERENCES', 'UNIQUE', 'CHECK', 'COLLATE', 'GENERATED', 'ON', 'COMMENT', 'AUTO_INCREMENT', 'FIRST', 'AFTER']);

interface ParsedColumn {
  column: ColumnDef;
  fks: FkDef[];
  indexes: IndexDef[];
}

/** Lit `REFERENCES t [(cols)] [ON DELETE …]` (le mot REFERENCES est déjà consommé). */
function references(cur: Cursor, columns: string[], name?: string): FkDef | undefined {
  const refTable = cur.name();
  if (!refTable) return undefined;
  const refColumns = columnList(cur.group(), cur.src);
  // ON DELETE / ON UPDATE / MATCH / DEFERRABLE : sans effet sur le schéma.
  while (cur.is('ON', 'MATCH', 'DEFERRABLE', 'NOT', 'INITIALLY') && !(cur.is('NOT') && isWord(cur.peek(1), 'NULL'))) {
    if (cur.accept('ON')) {
      cur.next();
      if (cur.is('SET', 'NO')) cur.next();
      cur.next();
    } else cur.next();
  }
  return { name, columns, refTable, refColumns };
}

/** Définition de colonne : `nom type [contraintes…]`. */
function columnDef(toks: Tok[], src: string): ParsedColumn | undefined {
  if (!isIdent(toks[0])) return undefined;
  const name = cleanIdent(toks[0].v);
  const cur = new Cursor(toks, src);
  cur.i = 1;
  // Type : jusqu'au premier mot-clé de contrainte de premier niveau.
  const typeToks: Tok[] = [];
  let depth = 0;
  while (!cur.done) {
    const tok = cur.peek()!;
    if (depth === 0 && tok.t === 'word') {
      const up = tok.v.toUpperCase();
      if (TYPE_STOP.has(up) || (up === 'CHARACTER' && isWord(cur.peek(1), 'SET'))) break;
    }
    if (tok.v === '(') depth++;
    if (tok.v === ')') depth--;
    typeToks.push(cur.next()!);
  }
  const type = typeToks.length ? compact(src.slice(typeToks[0].start, typeToks[typeToks.length - 1].end)) : undefined;
  const serial = !!type && /^(small|big)?serial\d?$/i.test(type);
  const column: ColumnDef = { name, type, nullable: !serial };
  if (serial) column.auto = true;
  const fks: FkDef[] = [];
  const indexes: IndexDef[] = [];
  let constraint: string | undefined;

  while (!cur.done) {
    if (cur.accept('CONSTRAINT')) {
      constraint = cleanIdent(cur.next()?.v ?? '');
      continue;
    }
    if (cur.accept('NOT', 'NULL')) column.nullable = false;
    else if (cur.accept('NULL')) column.nullable = true;
    else if (cur.accept('PRIMARY', 'KEY')) {
      column.primaryKey = true;
      column.nullable = false;
    } else if (cur.accept('UNIQUE')) {
      cur.accept('KEY');
      indexes.push({ name: constraint, columns: [name], unique: true });
    } else if (cur.accept('REFERENCES')) {
      const fk = references(cur, [name], constraint);
      if (fk) fks.push(fk);
    } else if (cur.accept('DEFAULT')) {
      const first = cur.next();
      if (!first) break;
      let last = first;
      let d = first.v === '(' ? 1 : 0;
      while (!cur.done) {
        const tok = cur.peek()!;
        if (d === 0 && tok.t === 'word' && DEFAULT_STOP.has(tok.v.toUpperCase())) break;
        if (tok.v === '(') d++;
        if (tok.v === ')') d--;
        last = cur.next()!;
      }
      column.default = compact(src.slice(first.start, last.end));
    } else if (cur.accept('CHECK')) cur.skipGroup();
    else if (cur.accept('GENERATED')) {
      column.auto = true;
      while (!cur.done && !cur.is('NOT', 'NULL', 'PRIMARY', 'UNIQUE', 'REFERENCES', 'CONSTRAINT', 'CHECK', 'DEFAULT')) {
        if (cur.peek()?.v === '(') cur.skipGroup();
        else cur.next();
      }
    } else if (cur.accept('AS')) {
      column.auto = true;
      cur.skipGroup();
    } else if (cur.is('AUTO_INCREMENT', 'AUTOINCREMENT', 'IDENTITY')) {
      cur.next();
      cur.skipGroup();
      column.auto = true;
    } else if (cur.accept('COLLATE') || cur.accept('COMMENT') || cur.accept('CHARSET') || cur.accept('CHARACTER', 'SET')) cur.next();
    else if (cur.accept('ON', 'UPDATE')) {
      cur.next();
      cur.skipGroup();
    } else cur.next();
    constraint = undefined;
  }
  return { column, fks, indexes };
}

interface TableConstraint {
  pk?: string[];
  fk?: FkDef;
  index?: IndexDef;
  name?: string;
}

const CONSTRAINT_START = new Set(['CONSTRAINT', 'PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK', 'KEY', 'INDEX', 'FULLTEXT', 'SPATIAL', 'EXCLUDE', 'LIKE', 'PERIOD']);

const isConstraintStart = (toks: Tok[]) =>
  toks[0]?.t === 'word' &&
  CONSTRAINT_START.has(toks[0].v.toUpperCase()) &&
  // `key VARCHAR(10)` reste une colonne : KEY / INDEX doivent être suivis d'un nom puis d'une parenthèse, ou d'une parenthèse.
  (!isWord(toks[0], 'KEY', 'INDEX') || toks[1]?.v === '(' || toks[2]?.v === '(');

/** Contrainte de table : PRIMARY KEY, FOREIGN KEY, UNIQUE, INDEX / KEY (MySQL). */
function tableConstraint(toks: Tok[], src: string): TableConstraint | undefined {
  const cur = new Cursor(toks, src);
  let name: string | undefined;
  if (cur.accept('CONSTRAINT')) name = cleanIdent(cur.next()?.v ?? '');
  if (cur.accept('PRIMARY', 'KEY')) {
    if (!cur.peek() || cur.peek()!.v !== '(') cur.next(); // MySQL : PRIMARY KEY nom (…)
    return { pk: columnList(cur.group(), src), name };
  }
  if (cur.accept('FOREIGN', 'KEY')) {
    if (isIdent(cur.peek())) cur.next(); // MySQL : FOREIGN KEY nom (…)
    const columns = columnList(cur.group(), src);
    if (!cur.accept('REFERENCES')) return undefined;
    const fk = references(cur, columns, name);
    return fk ? { fk, name } : undefined;
  }
  const unique = cur.accept('UNIQUE');
  if (cur.is('KEY', 'INDEX', 'FULLTEXT', 'SPATIAL') || unique) {
    while (cur.is('KEY', 'INDEX', 'FULLTEXT', 'SPATIAL')) cur.next();
    if (isIdent(cur.peek()) && cur.peek(1)?.v === '(') name = cleanIdent(cur.next()!.v);
    if (cur.accept('USING')) cur.next();
    const columns = columnList(cur.group(), src);
    return columns.length ? { index: { name, columns, unique }, name } : undefined;
  }
  return { name };
}

// ───────────── Instructions ─────────────

const MAX_STATEMENT = 400;
const clip = (s: string) => (s.length > MAX_STATEMENT ? `${s.slice(0, MAX_STATEMENT - 1)}…` : s);

interface Ctx {
  line: number;
  statement: string;
  src: string;
  /** Ligne d'un index de `src`. */
  lineAt: (offset: number) => number;
}

function op(ctx: Ctx, kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}, statement = ctx.statement): SchemaOp {
  return makeOp(kind, '', { line: ctx.line, statement: clip(statement), ...extra });
}

function createTable(cur: Cursor, ctx: Ctx): SchemaOp[] {
  const ifNotExists = cur.accept('IF', 'NOT', 'EXISTS');
  const table = cur.name();
  if (!table) return [];
  const items = cur.group();
  if (!items) return [op(ctx, 'create_table', { table, def: { columns: [], ifNotExists } })];
  const columns: ColumnDef[] = [];
  const fks: FkDef[] = [];
  const indexes: IndexDef[] = [];
  let pk: string[] | undefined;
  for (const toks of items) {
    if (isConstraintStart(toks)) {
      const c = tableConstraint(toks, ctx.src);
      if (c?.pk) pk = c.pk;
      if (c?.fk) fks.push(c.fk);
      if (c?.index) indexes.push(c.index);
      continue;
    }
    const parsed = columnDef(toks, ctx.src);
    if (!parsed) continue;
    columns.push({ ...parsed.column, line: ctx.lineAt(toks[0].start) });
    fks.push(...parsed.fks);
    indexes.push(...parsed.indexes);
  }
  if (!pk && columns.some((c) => c.primaryKey)) pk = columns.filter((c) => c.primaryKey).map((c) => c.name);
  return [op(ctx, 'create_table', { table, def: { columns, fks, indexes, pk, ifNotExists } })];
}

function createIndex(cur: Cursor, ctx: Ctx, unique: boolean): SchemaOp[] {
  const concurrent = cur.accept('CONCURRENTLY');
  cur.accept('IF', 'NOT', 'EXISTS');
  let name: string | undefined;
  if (!cur.is('ON')) name = cur.name();
  if (!cur.accept('ON')) return [];
  cur.accept('ONLY');
  const table = cur.name();
  if (!table) return [];
  if (cur.accept('USING')) cur.next();
  const columns = columnList(cur.group(), ctx.src);
  const partial = topLevelWord(cur.rest(), 'WHERE');
  return [
    op(ctx, 'create_index', {
      table,
      index: name,
      def: { indexes: [{ name, columns, unique }], concurrent, partial },
    }),
  ];
}

/** Une action d'ALTER TABLE (ADD …, DROP …, ALTER COLUMN …, RENAME …, MODIFY / CHANGE MySQL). */
function alterAction(toks: Tok[], table: string, ctx: Ctx): SchemaOp[] {
  const cur = new Cursor(toks, ctx.src);
  const stmt = `ALTER TABLE ${table} ${cur.text()}`;
  const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => op(ctx, kind, { table, ...extra }, stmt);

  if (cur.accept('ADD')) {
    if (isConstraintStart(cur.rest())) {
      const c = tableConstraint(cur.rest(), ctx.src);
      if (!c) return [];
      const notValid = topLevelWord(cur.rest(), 'VALID');
      if (c.index && isWord(cur.peek(), 'KEY', 'INDEX', 'FULLTEXT', 'SPATIAL')) {
        return [mk('create_index', { index: c.index.name, def: { indexes: [c.index], concurrent: false } })];
      }
      if (!c.pk && !c.fk && !c.index) return []; // CHECK, EXCLUDE…
      return [mk('add_constraint', { def: { pk: c.pk, fks: c.fk ? [c.fk] : [], indexes: c.index ? [c.index] : [], constraint: c.name, notValid } })];
    }
    cur.accept('COLUMN');
    const ifNotExists = cur.accept('IF', 'NOT', 'EXISTS');
    const defs = cur.peek()?.v === '(' ? cur.group()! : [cur.rest()];
    return defs.flatMap((d) => {
      const parsed = columnDef(d, ctx.src);
      if (!parsed) return [];
      return [mk('add_column', { column: parsed.column.name, def: { column: { ...parsed.column, line: ctx.line }, fks: parsed.fks, indexes: parsed.indexes, ifNotExists } })];
    });
  }

  if (cur.accept('DROP')) {
    if (cur.accept('CONSTRAINT')) {
      cur.accept('IF', 'EXISTS');
      return [mk('drop_constraint', { def: { constraint: cleanIdent(cur.next()?.v ?? '') } })];
    }
    if (cur.accept('PRIMARY', 'KEY')) return [mk('drop_constraint', { def: { pk: [] } })];
    if (cur.accept('FOREIGN', 'KEY')) return [mk('drop_constraint', { def: { constraint: cleanIdent(cur.next()?.v ?? '') } })];
    if (cur.is('INDEX', 'KEY')) {
      cur.next();
      return [mk('drop_index', { index: cleanIdent(cur.next()?.v ?? '') })];
    }
    if (cur.accept('CHECK')) return [];
    cur.accept('COLUMN');
    cur.accept('IF', 'EXISTS');
    const col = cur.next();
    if (!isIdent(col)) return [];
    return [mk('drop_column', { column: cleanIdent(col!.v), destructive: true })];
  }

  if (cur.accept('ALTER')) {
    cur.accept('COLUMN');
    const col = cur.next();
    if (!isIdent(col)) return [];
    const column = cleanIdent(col!.v);
    const alter: { type?: string; nullable?: boolean; default?: string | null } = {};
    if (cur.accept('TYPE') || cur.accept('SET', 'DATA', 'TYPE')) {
      const typeToks: Tok[] = [];
      while (!cur.done && !cur.is('USING', 'COLLATE')) typeToks.push(cur.next()!);
      alter.type = cur.text(typeToks);
    } else if (cur.accept('SET', 'NOT', 'NULL')) alter.nullable = false;
    else if (cur.accept('DROP', 'NOT', 'NULL')) alter.nullable = true;
    else if (cur.accept('SET', 'DEFAULT')) alter.default = cur.text();
    else if (cur.accept('DROP', 'DEFAULT')) alter.default = null;
    else return [];
    return [mk('alter_column', { column, def: { alter } })];
  }

  if (cur.accept('MODIFY')) {
    cur.accept('COLUMN');
    const parsed = columnDef(cur.rest(), ctx.src);
    if (!parsed) return [];
    return [mk('alter_column', { column: parsed.column.name, def: { column: parsed.column, fks: parsed.fks, indexes: parsed.indexes } })];
  }

  if (cur.accept('CHANGE')) {
    cur.accept('COLUMN');
    const old = cur.next();
    const parsed = columnDef(cur.rest(), ctx.src);
    if (!isIdent(old) || !parsed) return [];
    const from = cleanIdent(old!.v);
    const ops: SchemaOp[] = [];
    if (from.toLowerCase() !== parsed.column.name.toLowerCase()) ops.push(mk('rename_column', { column: from, def: { newName: parsed.column.name } }));
    ops.push(mk('alter_column', { column: parsed.column.name, def: { column: parsed.column } }));
    return ops;
  }

  if (cur.accept('RENAME')) {
    if (cur.accept('CONSTRAINT') || cur.accept('INDEX') || cur.accept('KEY')) return [];
    if (cur.accept('TO') || cur.accept('AS') || (isIdent(cur.peek()) && !cur.is('COLUMN') && !isWord(cur.peek(1), 'TO'))) {
      const newName = cur.name();
      return newName ? [mk('rename_table', { def: { newName } })] : [];
    }
    cur.accept('COLUMN');
    const from = cur.next();
    if (!isIdent(from) || !cur.accept('TO')) return [];
    const to = cur.next();
    if (!isIdent(to)) return [];
    return [mk('rename_column', { column: cleanIdent(from!.v), def: { newName: cleanIdent(to!.v) } })];
  }
  return [];
}

function alterTable(cur: Cursor, ctx: Ctx): SchemaOp[] {
  cur.accept('IF', 'EXISTS');
  cur.accept('ONLY');
  const table = cur.name();
  if (!table) return [];
  if (cur.peek()?.v === '*') cur.next();
  return splitTokens(cur.rest()).flatMap((toks) => alterAction(toks, table, ctx));
}

function names(cur: Cursor): string[] {
  const out: string[] = [];
  while (!cur.done) {
    const n = cur.name();
    if (n) out.push(n);
    if (cur.peek()?.v === ',') cur.next();
    else break;
  }
  return out;
}

function statementOps(stmt: SqlStatement, lineOffset: number): SchemaOp[] {
  const toks = tokenize(stmt.code);
  if (!toks.length) return [];
  const cur = new Cursor(toks, stmt.code);
  const line = stmt.line + lineOffset;
  const lineAt = (offset: number) => line + (stmt.code.slice(0, offset).match(/\n/g) ?? []).length;
  const ctx: Ctx = { line, statement: compact(stmt.text), src: stmt.code, lineAt };

  if (cur.accept('CREATE')) {
    cur.accept('OR', 'REPLACE');
    while (cur.is('GLOBAL', 'LOCAL', 'TEMP', 'TEMPORARY', 'UNLOGGED')) cur.next();
    if (cur.accept('TABLE')) return createTable(cur, ctx);
    const unique = cur.accept('UNIQUE');
    while (cur.is('CLUSTERED', 'NONCLUSTERED', 'FULLTEXT', 'SPATIAL')) cur.next();
    if (cur.accept('INDEX')) return createIndex(cur, ctx, unique);
    const kind = cur.next();
    if (!kind || kind.t !== 'word') return [];
    if (/^(EXTENSION|VIEW|MATERIALIZED|TYPE|FUNCTION|PROCEDURE|TRIGGER|SEQUENCE|SCHEMA|POLICY|DOMAIN|ENUM|EVENT|RULE)$/i.test(kind.v)) {
      return [op(ctx, 'raw', { detail: rawLabel(ctx.statement) })];
    }
    return [];
  }

  if (cur.accept('ALTER')) {
    if (cur.accept('TABLE')) return alterTable(cur, ctx);
    if (cur.is('TYPE', 'VIEW', 'SEQUENCE', 'FUNCTION', 'SCHEMA', 'DOMAIN', 'POLICY')) return [op(ctx, 'raw', { detail: rawLabel(ctx.statement) })];
    return [];
  }

  if (cur.accept('DROP')) {
    if (cur.accept('TABLE')) {
      cur.accept('IF', 'EXISTS');
      return names(cur).map((table) => op(ctx, 'drop_table', { table, destructive: true }));
    }
    if (cur.accept('INDEX')) {
      cur.accept('CONCURRENTLY');
      cur.accept('IF', 'EXISTS');
      const list = names(cur);
      const table = cur.accept('ON') ? cur.name() : undefined;
      // `DROP INDEX schema.idx` : le nom qualifié désigne l'index, pas une table.
      return list.map((n) => op(ctx, 'drop_index', { table, index: n.split('.').pop() }));
    }
    const kind = cur.peek();
    if (kind?.t === 'word' && /^(EXTENSION|VIEW|MATERIALIZED|TYPE|FUNCTION|PROCEDURE|TRIGGER|SEQUENCE|SCHEMA|POLICY|DOMAIN|DATABASE)$/i.test(kind.v)) {
      return [op(ctx, 'raw', { detail: rawLabel(ctx.statement), destructive: /^(SCHEMA|DATABASE)$/i.test(kind.v) })];
    }
    return [];
  }

  if (cur.accept('RENAME', 'TABLE')) {
    // MySQL : RENAME TABLE a TO b, c TO d
    return splitTokens(cur.rest()).flatMap((part) => {
      const c = new Cursor(part, stmt.code);
      const from = c.name();
      const to = c.accept('TO') ? c.name() : undefined;
      return from && to ? [op(ctx, 'rename_table', { table: from, def: { newName: to } })] : [];
    });
  }

  if (cur.accept('TRUNCATE')) {
    cur.accept('TABLE');
    cur.accept('ONLY');
    return names(cur).map((table) => op(ctx, 'data', { table, destructive: true, def: { unbounded: 'truncate' } }));
  }

  if (cur.accept('DELETE')) {
    cur.accept('FROM');
    cur.accept('ONLY');
    const table = cur.name();
    if (!table) return [];
    const bounded = topLevelWord(cur.rest(), 'WHERE');
    return [op(ctx, 'data', { table, destructive: !bounded, def: bounded ? {} : { unbounded: 'delete' } })];
  }

  if (cur.accept('UPDATE')) {
    cur.accept('ONLY');
    const table = cur.name();
    if (!table) return [];
    const bounded = topLevelWord(cur.rest(), 'WHERE');
    return [op(ctx, 'data', { table, destructive: !bounded, def: bounded ? {} : { unbounded: 'update' } })];
  }

  if (cur.accept('INSERT') || cur.accept('REPLACE') || cur.accept('UPSERT')) {
    cur.accept('IGNORE');
    cur.accept('INTO');
    const table = cur.name();
    return table ? [op(ctx, 'data', { table })] : [];
  }

  if (cur.accept('COPY')) {
    const table = cur.name();
    return table && cur.is('FROM') ? [op(ctx, 'data', { table })] : [];
  }
  return [];
}

const UP_MARKER = /^[ \t]*--[ \t]*(?:migrate:up|\+(?:goose|migrate)[ \t]+up)\b/im;
const DOWN_MARKER = /^[ \t]*--[ \t]*(?:migrate:down|\+(?:goose|migrate)[ \t]+down)\b/im;

/**
 * Opérations de schéma et de données d'un script SQL. `line` décale les numéros de ligne
 * (SQL embarqué dans une migration Ruby / Python / JS).
 */
export function parseSql(sql: string, opts: { line?: number } = {}): SchemaOp[] {
  const offset = (opts.line ?? 1) - 1;
  const ops: SchemaOp[] = [];
  // dbmate (`-- migrate:down`), goose et sql-migrate (`-- +goose Down`) : la partie descendante n'est pas jouée.
  for (const stmt of splitSql(upSection(sql, UP_MARKER, DOWN_MARKER))) {
    try {
      ops.push(...statementOps(stmt, offset));
    } catch {
      // Instruction illisible : on l'ignore plutôt que de faire échouer le rapport.
    }
  }
  return ops;
}

/**
 * Contenu significatif d'un script : partie montante, sans commentaires ni espaces (comme `git diff -w`).
 * Deux versions au même contenu ne diffèrent que par la forme.
 */
export function sqlBody(sql: string): string {
  return splitSql(upSection(sql, UP_MARKER, DOWN_MARKER)).map((s) => s.code.replace(/\s+/g, '')).join(';');
}
