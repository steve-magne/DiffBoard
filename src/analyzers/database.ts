import path from 'node:path/posix';
import { isCode } from '../classify.js';
import type { AnalysisContext } from '../context.js';
import type {
  DatabaseResult, DbColumn, DbDialect, DbEngine, DbForeignKey, DbIndex, DbMigration, DbOperation, DbSchemaFile, DbTable, DbUsage, Finding,
} from '../types/index.js';
import { jsEngine, jsMigrationEngine, parseJsMigration } from './db/js.js';
import { stripComments } from './db/lex.js';
import {
  annotateAlter, cmp, colKey, describeColumn, emptyTableDef, fuzzyKey, makeOp, normType, pascal, publicOp, replay, sameDefault, singular, tableKey,
  type ColumnDef, type Schema, type SchemaOp, type TableDef,
} from './db/model.js';
import { parsePrisma } from './db/prisma.js';
import { alembicRevision, parseAlembic, parseDjango } from './db/python.js';
import { parseRails } from './db/rails.js';
import { parseSql, sqlBody } from './db/sql.js';
import { finding, uniqueFindings } from './util.js';
import { tr } from '../i18n.js';

// Spectre Base de données : migrations (SQL, Rails, Django, Alembic, Knex, TypeORM, Sequelize) et schémas
// déclaratifs (Prisma, db/schema.rb, structure.sql). Les migrations d'une même racine (sous-dossiers compris) sont
// rejouées dans l'ordre à la base et au head ; le diff des deux schémas donne les tables, colonnes, clés et index touchés.

type Kind = { role: 'migration' | 'schema'; engine: DbEngine; parser: 'sql' | 'prisma' | 'rails' | 'django' | 'alembic' | 'js'; group: string };

// Pas de `sql/` ni de `versions/` génériques : requêtes sqlc, code d'accès aux données… n'y sont pas des migrations.
const MIGRATION_DIRS = 'migrations?|migrate|flyway|changelog|changesets?|drizzle';
const MIGRATION_DIR = new RegExp(`(^|/)(${MIGRATION_DIRS})/`, 'i');
const MIGRATION_SEGMENT = new RegExp(`^(${MIGRATION_DIRS})$`, 'i');
const TEST_OR_SEED = /(^|\/)(tests?|__tests__|spec|fixtures|seeds?|e2e)\//i;
/** Retour arrière (golang-migrate / sqlx `x.down.sql`, Diesel `down.sql`, Flyway `U1__x.sql`) : jamais rejoué vers l'avant. */
const DOWN_SQL = /(^|[./])down\.sql$|\.undo\.sql$|(^|\/)U\d+(?:[._]\d+)*__[^/]*\.sql$/i;
const FLYWAY_VERSION = /^V(\d+(?:[._]\d+)*)__/;

/** Racine des migrations : le dossier de migrations le plus proche (sous-dossiers Flyway, Diesel, Prisma Migrate). */
function migrationRoot(p: string): string {
  const parts = path.dirname(p).split('/');
  for (let i = parts.length - 1; i >= 0; i--) if (MIGRATION_SEGMENT.test(parts[i])) return parts.slice(0, i + 1).join('/');
  return path.dirname(p);
}

/** Rôle d'un fichier pour le spectre (undefined : sans rapport avec la base). */
export function dbKind(p: string, text: string | undefined): Kind | undefined {
  if (TEST_OR_SEED.test(p)) return undefined;
  const dir = path.dirname(p);
  const base = path.basename(p);
  if (base.endsWith('.prisma')) return { role: 'schema', engine: 'prisma', parser: 'prisma', group: dir };
  if (/(^|\/)db\/schema\.rb$/.test(p)) return { role: 'schema', engine: 'rails', parser: 'rails', group: p };
  if (/(^|\/)(structure|schema)\.sql$/.test(p) && !MIGRATION_DIR.test(p)) return { role: 'schema', engine: 'sql', parser: 'sql', group: p };
  if (base.endsWith('.sql')) {
    // Hors dossier de migrations, seul un nom de migration compte : Flyway `V1__x.sql`, ou `001_x.sql` sous `sql/` (goose + sqlc).
    const named = FLYWAY_VERSION.test(base) || (/(^|\/)sql\//i.test(p) && /^\d+[_.-]/.test(base));
    if ((!MIGRATION_DIR.test(p) && !named) || DOWN_SQL.test(p)) return undefined;
    const prismaMigrate = /(^|\/)migrations\/[^/]+\/migration\.sql$/.test(p);
    return { role: 'migration', engine: prismaMigrate ? 'prisma' : 'sql', parser: 'sql', group: migrationRoot(p) };
  }
  if (/(^|\/)db\/migrate\/[^/]+\.rb$/.test(p)) return { role: 'migration', engine: 'rails', parser: 'rails', group: dir };
  if (/\.py$/.test(p)) {
    if (/(^|\/)(alembic|migrations)\/versions\/[^/]+\.py$/.test(p)) return { role: 'migration', engine: 'alembic', parser: 'alembic', group: dir };
    if (/(^|\/)migrations\/\d{4}_[^/]+\.py$/.test(p)) return { role: 'migration', engine: 'django', parser: 'django', group: dir };
    return undefined;
  }
  if (/\.[cm]?[jt]s$/.test(p) && MIGRATION_DIR.test(p) && text) {
    const engine = jsMigrationEngine(text);
    if (engine) return { role: 'migration', engine, parser: 'js', group: migrationRoot(p) };
  }
  return undefined;
}

function parseOps(kind: Kind, file: string, text: string): SchemaOp[] {
  try {
    switch (kind.parser) {
      case 'sql':
        return parseSql(text);
      case 'rails':
        return parseRails(text);
      case 'django':
        return parseDjango(text, file);
      case 'alembic':
        return parseAlembic(text);
      case 'js': {
        const engine = jsEngine(text);
        return engine ? parseJsMigration(text, engine) : [];
      }
      default:
        return [];
    }
  } catch {
    return []; // un fichier illisible ne fait jamais échouer le rapport
  }
}

/** Compare deux suites de chiffres par valeur (`9` < `10`, `007` ≡ `7`), sans conversion en nombre. */
const numCmp = (x: string, y: string) => {
  const a = x.replace(/^0+(?=\d)/, '');
  const b = y.replace(/^0+(?=\d)/, '');
  return a.length - b.length || cmp(a, b);
};

/**
 * Tri naturel indépendant de la locale : `V2__` < `V10__`, `9_x` < `10_x`. Deux versions Flyway se comparent
 * composante par composante (`V1__` < `V1_1__` ≡ `V1.1__` < `V2__`).
 */
function migrationCmp(a: string, b: string): number {
  const va = FLYWAY_VERSION.exec(a)?.[1].split(/[._]/);
  const vb = FLYWAY_VERSION.exec(b)?.[1].split(/[._]/);
  if (va && vb) {
    for (let i = 0; i < Math.max(va.length, vb.length); i++) {
      if (va[i] === undefined || vb[i] === undefined) return va.length - vb.length;
      const d = numCmp(va[i], vb[i]);
      if (d) return d;
    }
  }
  const ca = a.match(/\d+|\D+/g) ?? [];
  const cb = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(ca.length, cb.length); i++) {
    const d = /^\d/.test(ca[i]) && /^\d/.test(cb[i]) ? numCmp(ca[i], cb[i]) : cmp(ca[i], cb[i]);
    if (d) return d;
  }
  return ca.length - cb.length || cmp(a, b);
}

/** Ordre de rejeu : nom de fichier (horodatages, versions), chaîne de révisions pour Alembic. */
function orderFiles(kind: Kind, files: { file: string; text: string }[]): { file: string; text: string }[] {
  const sorted = [...files].sort((a, b) => migrationCmp(path.basename(a.file), path.basename(b.file)) || migrationCmp(a.file, b.file));
  if (kind.parser !== 'alembic') return sorted;
  // ponytail: tri topologique simple sur down_revision ; les branches fusionnées gardent l'ordre alphabétique.
  const revs = sorted.map((f) => ({ f, ...alembicRevision(f.text) }));
  const done = new Set<string>();
  const out: typeof sorted = [];
  while (out.length < revs.length) {
    const next = revs.find((r) => !out.includes(r.f) && (r.down ?? []).every((d) => done.has(d) || !revs.some((x) => x.revision === d)));
    const pick = next ?? revs.find((r) => !out.includes(r.f))!;
    out.push(pick.f);
    if (pick.revision) done.add(pick.revision);
  }
  return out;
}

/** Empreinte d'une opération pour comparer deux versions d'une migration : sans ligne ni texte d'origine. */
const opKey = (op: SchemaOp) => JSON.stringify(op, (k, v: unknown) => (k === 'line' || k === 'statement' ? undefined : v));

/** Contenu d'une migration sans commentaires ni espaces (indentation gardée en Python) : égal si seule la forme change. */
function migrationBody(kind: Kind, text: string): string {
  if (kind.parser === 'sql') return sqlBody(text);
  const lang = kind.parser === 'rails' ? 'rb' : kind.parser === 'js' ? 'js' : 'py';
  return stripComments(text, lang)
    .split('\n')
    .map((l) => (lang === 'py' ? /^\s*/.exec(l)![0] : '') + l.replace(/\s+/g, ''))
    .filter((l) => l.trim())
    .join('\n');
}

/** Libellé lisible d'une opération dont le parseur n'a pas fourni de détail. */
function describe(op: SchemaOp): DbOperation {
  if (!op.detail) {
    const d = op.def ?? {};
    const t = op.table ?? '?';
    const cols = (xs: string[] | undefined) => (xs ?? []).join(', ');
    const idx = d.indexes?.[0];
    const fk = d.fks?.[0];
    const text: Partial<Record<SchemaOp['kind'], string>> = {
      create_table: tr(`Table ${t} créée${d.columns?.length ? ` (${d.columns.length} colonnes)` : ''}`, `Table ${t} created${d.columns?.length ? ` (${d.columns.length} columns)` : ''}`),
      drop_table: tr(`Table ${t} supprimée`, `Table ${t} dropped`),
      rename_table: tr(`Table ${t} renommée en ${d.newName ?? '?'}`, `Table ${t} renamed to ${d.newName ?? '?'}`),
      add_column: `${t}.${op.column ?? d.column?.name} ${tr('ajoutée', 'added')}${d.column ? ` (${describeColumn(d.column)})` : ''}`,
      drop_column: `${t}.${op.column} ${tr('supprimée', 'dropped')}`,
      alter_column: `${t}.${op.column} ${tr('modifiée', 'altered')}`,
      rename_column: tr(`${t}.${op.column} renommée en ${d.newName ?? '?'}`, `${t}.${op.column} renamed to ${d.newName ?? '?'}`),
      create_index: tr(
        `Index ${idx?.unique ? 'unique ' : ''}${op.index ? `${op.index} ` : ''}sur ${t}(${cols(idx?.columns)})${d.concurrent ? ' — CONCURRENTLY' : ''}`,
        `${idx?.unique ? 'Unique index' : 'Index'} ${op.index ? `${op.index} ` : ''}on ${t}(${cols(idx?.columns)})${d.concurrent ? ' — CONCURRENTLY' : ''}`,
      ),
      drop_index: tr(`Index ${op.index ?? cols(d.columnsRef)} supprimé`, `Index ${op.index ?? cols(d.columnsRef)} dropped`),
      add_constraint: fk
        ? tr(`Clé étrangère ${t}(${cols(fk.columns)}) → ${fk.refTable}`, `Foreign key ${t}(${cols(fk.columns)}) → ${fk.refTable}`)
        : d.pk
          ? tr(`Clé primaire ${t}(${cols(d.pk)})`, `Primary key ${t}(${cols(d.pk)})`)
          : idx
            ? tr(`Contrainte unique ${t}(${cols(idx.columns)})`, `Unique constraint ${t}(${cols(idx.columns)})`)
            : tr(`Contrainte ajoutée sur ${t}`, `Constraint added on ${t}`),
      drop_constraint: tr(`Contrainte ${d.constraint ?? ''} retirée de ${t}`, `Constraint ${d.constraint ?? ''} removed from ${t}`).replace('  ', ' '),
      data: d.unbounded
        ? `${d.unbounded === 'truncate' ? 'TRUNCATE' : d.unbounded === 'delete' ? tr('DELETE sans WHERE', 'DELETE without WHERE') : tr('UPDATE sans WHERE', 'UPDATE without WHERE')} ${tr('sur', 'on')} ${t}`
        : tr(`Modification de données sur ${t}`, `Data change on ${t}`),
    };
    op.detail = text[op.kind] ?? op.statement ?? op.kind;
  }
  return publicOp(op);
}

// ───────────── Diff de schémas ─────────────

interface Renames {
  tables: Map<string, string>; // clé nouveau nom → ancien nom
  columns: Map<string, Map<string, string>>; // table → colKey(nouveau) → ancien nom
}

function collectRenames(ops: SchemaOp[], renames: Renames) {
  for (const op of ops) {
    if (op.kind === 'rename_table' && op.table && op.def?.newName) renames.tables.set(tableKey(op.def.newName), op.table);
    if (op.kind === 'rename_column' && op.table && op.column && op.def?.newName) {
      const t = tableKey(op.table);
      if (!renames.columns.has(t)) renames.columns.set(t, new Map());
      renames.columns.get(t)!.set(colKey(op.def.newName), op.column);
    }
  }
}

const fkKey = (fk: { columns: string[]; refTable: string }) => `${fk.columns.map(colKey).join(',')}>${fuzzyKey(fk.refTable)}`;
const idxKey = (i: { columns: string[]; unique: boolean }) => `${i.unique ? 'u' : 'i'}:${i.columns.map(colKey).join(',')}`;

function columnOut(c: ColumnDef, status: DbColumn['status']): DbColumn {
  const out: DbColumn = { name: c.name, type: c.type, nullable: c.nullable, status };
  if (c.default !== undefined) out.default = c.default;
  if (c.primaryKey) out.primaryKey = true;
  return out;
}

function sameColumn(a: ColumnDef, b: ColumnDef): boolean {
  return normType(a.type) === normType(b.type) && a.nullable === b.nullable && !!a.primaryKey === !!b.primaryKey && sameDefault(a.default, b.default);
}

export function diffTable(base: TableDef | undefined, head: TableDef | undefined, renames: Renames): DbTable {
  const ref = (head ?? base)!;
  const previousName = head ? renames.tables.get(tableKey(head.name)) : undefined;
  const colRenames = renames.columns.get(tableKey(ref.name)) ?? new Map<string, string>();
  const baseCols = new Map((base?.columns ?? []).map((c) => [colKey(c.name), c]));
  const columns: DbColumn[] = [];
  const seen = new Set<string>();
  for (const c of head?.columns ?? []) {
    const old = colRenames.get(colKey(c.name));
    const b = baseCols.get(colKey(c.name)) ?? (old ? baseCols.get(colKey(old)) : undefined);
    if (b) seen.add(colKey(b.name));
    if (!base || !b) {
      columns.push(columnOut(c, base ? 'added' : head && !base ? 'added' : 'unchanged'));
    } else if (!sameColumn(b, c) || (old && colKey(old) !== colKey(c.name))) {
      const col = columnOut(c, 'modified');
      col.before = describeColumn(b);
      col.after = describeColumn(c);
      if (old && colKey(old) !== colKey(c.name)) col.previousName = b.name;
      columns.push(col);
    } else columns.push(columnOut(c, 'unchanged'));
  }
  for (const b of base?.columns ?? []) if (!seen.has(colKey(b.name)) && head) columns.push(columnOut(b, 'removed'));
  if (!head) for (const b of base?.columns ?? []) columns.push(columnOut(b, 'removed'));

  const diffSet = <T extends { status?: string }>(b: T[], h: T[], key: (x: T) => string, out: (x: T, s: 'added' | 'removed' | 'unchanged') => T) => {
    const bk = new Map(b.map((x) => [key(x), x]));
    const hk = new Map(h.map((x) => [key(x), x]));
    const res: T[] = [];
    for (const [k, x] of hk) res.push(out(x, !base ? 'added' : bk.has(k) ? 'unchanged' : 'added'));
    for (const [k, x] of bk) if (!hk.has(k)) res.push(out(x, 'removed'));
    return res;
  };
  const foreignKeys = diffSet<DbForeignKey>(
    (base?.foreignKeys ?? []).map((f) => ({ columns: f.columns, refTable: f.refTable, refColumns: f.refColumns, status: 'unchanged' })),
    (head?.foreignKeys ?? []).map((f) => ({ columns: f.columns, refTable: f.refTable, refColumns: f.refColumns, status: 'unchanged' })),
    fkKey,
    (x, s) => ({ ...x, status: s }),
  );
  const indexes = diffSet<DbIndex>(
    (base?.indexes ?? []).map((i) => ({ name: i.name ?? '', columns: i.columns, unique: i.unique, status: 'unchanged' })),
    (head?.indexes ?? []).map((i) => ({ name: i.name ?? '', columns: i.columns, unique: i.unique, status: 'unchanged' })),
    idxKey,
    (x, s) => ({ ...x, name: x.name || `${x.unique ? 'unique' : 'index'}(${x.columns.join(', ')})`, status: s }),
  );

  const changed = columns.some((c) => c.status !== 'unchanged') || foreignKeys.some((f) => f.status !== 'unchanged') || indexes.some((i) => i.status !== 'unchanged') || !!previousName;
  const table: DbTable = {
    name: ref.name,
    status: !base ? 'added' : !head ? 'dropped' : changed ? 'modified' : 'unchanged',
    columns,
    foreignKeys,
    indexes,
    sources: [...new Set([...(base?.files ?? []), ...(head?.files ?? [])])].sort(),
  };
  if (ref.model) table.model = ref.model;
  if (previousName) table.previousName = previousName;
  return table;
}

/** Opérations déduites du diff d'un schéma déclaratif (Prisma, schema.rb, structure.sql). */
function schemaOps(base: Schema, head: Schema, file: string): SchemaOp[] {
  const ops: SchemaOp[] = [];
  const keys = [...new Set([...base.keys(), ...head.keys()])].sort();
  for (const k of keys) {
    const b = base.get(k);
    const h = head.get(k);
    const inFile = (t?: TableDef) => !t || t.files.has(file) || t.file === file;
    if (!inFile(h) && !inFile(b)) continue;
    if (!b && h) {
      ops.push(makeOp('create_table', tr(`Table ${h.name} créée`, `Table ${h.name} created`), { table: h.name, line: h.line }));
      continue;
    }
    if (b && !h) {
      ops.push(makeOp('drop_table', tr(`Table ${b.name} supprimée`, `Table ${b.name} dropped`), { table: b.name, destructive: true }));
      continue;
    }
    const bt = b!;
    const ht = h!;
    const bc = new Map(bt.columns.map((c) => [colKey(c.name), c]));
    const hc = new Map(ht.columns.map((c) => [colKey(c.name), c]));
    for (const [ck, c] of hc) {
      const old = bc.get(ck);
      if (!old) ops.push(makeOp('add_column', `${ht.name}.${c.name} ${tr('ajoutée', 'added')} (${describeColumn(c)})`, { table: ht.name, column: c.name, line: c.line, def: { column: c } }));
      else if (!sameColumn(old, c)) {
        const op = makeOp('alter_column', `${ht.name}.${c.name} ${tr('modifiée', 'altered')}`, { table: ht.name, column: c.name, line: c.line });
        annotateAlter(op, ht.name, old, c);
        ops.push(op);
      }
    }
    for (const [ck, c] of bc) if (!hc.has(ck)) ops.push(makeOp('drop_column', `${bt.name}.${c.name} ${tr('supprimée', 'dropped')}`, { table: bt.name, column: c.name, destructive: true }));
    const bf = new Set(bt.foreignKeys.map(fkKey));
    const hf = new Set(ht.foreignKeys.map(fkKey));
    for (const fk of ht.foreignKeys) if (!bf.has(fkKey(fk))) ops.push(makeOp('add_constraint', `${tr('Clé étrangère', 'Foreign key')} ${ht.name}(${fk.columns.join(', ')}) → ${fk.refTable}`, { table: ht.name, line: ht.line, def: { fks: [fk] } }));
    for (const fk of bt.foreignKeys) if (!hf.has(fkKey(fk))) ops.push(makeOp('drop_constraint', tr(`Clé étrangère ${bt.name}(${fk.columns.join(', ')}) → ${fk.refTable} retirée`, `Foreign key ${bt.name}(${fk.columns.join(', ')}) → ${fk.refTable} removed`), { table: bt.name }));
    const bi = new Set(bt.indexes.map(idxKey));
    const hi = new Set(ht.indexes.map(idxKey));
    for (const i of ht.indexes) if (!bi.has(idxKey(i))) ops.push(makeOp('create_index', `Index ${i.unique ? 'unique ' : ''}sur ${ht.name}(${i.columns.join(', ')})`, { table: ht.name, index: i.name, line: ht.line, def: { indexes: [i], concurrent: true } }));
    for (const i of bt.indexes) if (!hi.has(idxKey(i))) ops.push(makeOp('drop_index', tr(`Index sur ${bt.name}(${i.columns.join(', ')}) retiré`, `Index on ${bt.name}(${i.columns.join(', ')}) removed`), { table: bt.name, index: i.name }));
  }
  return ops;
}

// ───────────── Fusion entre moteurs ─────────────

const STATUS_RANK: Record<DbTable['status'], number> = { unchanged: 0, modified: 1, added: 2, dropped: 3 };

function mergeTables(into: Map<string, DbTable>, t: DbTable) {
  const key = fuzzyKey(t.name);
  const cur = into.get(key) ?? (t.model ? into.get(fuzzyKey(t.model)) : undefined);
  if (!cur) return void into.set(key, t);
  // Le nom SQL (souvent snake_case pluriel) prime sur le nom de modèle ORM.
  if (t.model && !cur.model) cur.model = t.model;
  else if (!t.model && cur.model) cur.name = t.name;
  if (STATUS_RANK[t.status] > STATUS_RANK[cur.status]) cur.status = t.status;
  const cols = new Map(cur.columns.map((c) => [colKey(c.name), c]));
  for (const c of t.columns) {
    const ex = cols.get(colKey(c.name));
    if (!ex) cur.columns.push(c);
    else if (ex.status === 'unchanged' && c.status !== 'unchanged') Object.assign(ex, { ...c, name: ex.name });
  }
  for (const fk of t.foreignKeys) if (!cur.foreignKeys.some((x) => fkKey(x) === fkKey(fk))) cur.foreignKeys.push(fk);
  for (const i of t.indexes) if (!cur.indexes.some((x) => idxKey(x) === idxKey(i))) cur.indexes.push(i);
  cur.sources = [...new Set([...cur.sources, ...t.sources])].sort();
  if (t.previousName && !cur.previousName) cur.previousName = t.previousName;
}

// ───────────── Utilisations dans le code ─────────────

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Imports (`import { EventEmitter } from 'events'`, `} from "events";` d'un import sur plusieurs lignes,
 * `from events import x`) : un nom de module n'est pas une table. Ligne par ligne, sans retour arrière coûteux.
 */
const IMPORTS = /^[ \t]*(?:(?:(?:import|export)\b|\})[^;'"`()=\n]*\bfrom[ \t]*(['"])[^'"\n]*\1|from[ \t]+[\w.]+[ \t]+import\b)/gm;

function codeFiles(ctx: AnalysisContext): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  for (const p of ctx.headPaths) {
    // Migrations et schémas (Alembic `alembic/versions/`, db/schema.rb…) ne sont pas du code applicatif.
    if (!isCode(p) || TEST_OR_SEED.test(p) || MIGRATION_DIR.test(p) || dbKind(p, undefined)) continue;
    const kind = ctx.fileByPath.get(p)?.kind;
    if (kind && kind !== 'source') continue;
    const text = ctx.readHead(p);
    if (text !== undefined && text.length < 512 * 1024) out.push({ file: p, text: text.replace(IMPORTS, ' ') });
  }
  return out;
}

/** Mot-clé insensible à la casse dans un motif qui, lui, l'est : from → [fF][rR][oO][mM]. */
const ci = (w: string) => w.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const alt = (xs: (string | undefined)[]) => [...new Set(xs.filter((n): n is string => !!n && n.length > 2))].map(escapeRe).join('|');
const SQL_CONTEXT = `(?:${['from', 'join', 'into', 'update', 'table'].map(ci).join('|')}|knex|trx|db|tableName|table_name|__tablename__|db_table|Entity|[a-z]\\w*Table)`;
const ORM_METHOD = 'objects|query|where|find\\w*|create\\w*|update\\w*|delete\\w*|destroy\\w*|upsert\\w*|insert\\w*|bulk_create|filter|exclude|count|aggregate|all|first|last|get|select|exists';

/**
 * Références à une table dans le code, noms sensibles à la casse et dans un contexte SQL / ORM : après
 * FROM / JOIN / INTO / UPDATE / TABLE, dans `knex('users')`, `db('users')`, `.from('users')`, `pgTable('users')`,
 * `tableName: 'users'`, `__tablename__ = 'users'`, `@Table(name = "users")`, `@Entity({ name: 'users' })`, le modèle
 * suivi d'une requête (`User.objects`, `User.findAll(`, `prisma.user.findMany(`, `getRepository(User)`) ou sa
 * définition sur une base ORM (`class User < ApplicationRecord`, `class User(models.Model)`, `extends Model`).
 * `Array.from(files)` / `Buffer.from(…)` (méthode statique d'une classe) ne comptent pas.
 * ponytail: contextes usuels sans AST ; un nom nu (`log`, `event`) ne compte plus, une phrase (« Update tags ») si.
 */
function tablePattern(t: DbTable): RegExp | undefined {
  const short = t.name.split('.').pop()!;
  const sqlNames = alt([t.name, short, t.previousName, t.previousName?.split('.').pop()]);
  const models = [t.model, pascal(singular(short))].filter((m): m is string => !!m);
  const modelNames = alt(models);
  const delegates = alt(models.map((m) => m[0].toLowerCase() + m.slice(1)));
  const parts = [
    sqlNames && `(?<![\\w$])(?<!\\b[A-Z][\\w$]*\\.)${SQL_CONTEXT}(?:\\s*[(:=]\\s*(?:\\{\\s*)?(?:name\\s*[:=]\\s*)?|\\s+)[\`"'\\[]?(?:[\\w"\`]+\\.)?[\`"']?(?:${sqlNames})(?![\\w$])`,
    modelNames && `(?<![\\w$])(?:${modelNames})\\s*\\.\\s*(?:${ORM_METHOD})\\b`,
    modelNames && `\\b(?:getRepository|InjectRepository|Repository|query|select)\\s*[<(]\\s*(?:${modelNames})\\b`,
    delegates && `\\.\\s*(?:${delegates})\\s*\\.\\s*(?:find|create|update|upsert|delete|count|aggregate|groupBy)\\w*\\s*\\(`,
    modelNames && `\\bclass\\s+(?:${modelNames})\\s*(?:<\\s*(?:ApplicationRecord|ActiveRecord::Base)\\b|\\(\\s*[\\w.]*(?:Model|Base)\\b|extends\\s+\\w*(?:Model|Entity)\\b)`,
  ].filter(Boolean);
  return parts.length ? new RegExp(parts.join('|')) : undefined;
}

function findUsages(files: { file: string; text: string }[], t: DbTable, column?: string): string[] {
  const tableRe = tablePattern(t);
  if (!tableRe) return [];
  const variants = column ? [...new Set([column, column.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase())])] : [];
  const colRe = column ? new RegExp(`\\b(${variants.map(escapeRe).join('|')})\\b`) : undefined;
  // ponytail: une colonne n'est retenue que dans les fichiers qui mentionnent aussi sa table ou son modèle.
  return files.filter((f) => tableRe.test(f.text) && (!colRe || colRe.test(f.text))).map((f) => f.file).sort();
}

// ───────────── Analyseur ─────────────

function detectDialect(ctx: AnalysisContext, provider: string | undefined, sqlTexts: string[]): DbDialect {
  const p = provider?.toLowerCase();
  if (p === 'postgresql' || p === 'postgres' || p === 'cockroachdb') return 'postgresql';
  if (p === 'mysql') return 'mysql';
  if (p === 'sqlite') return 'sqlite';
  const all = sqlTexts.join('\n');
  if (/`|\bAUTO_INCREMENT\b|\bENGINE\s*=/i.test(all)) return 'mysql';
  if (/\bAUTOINCREMENT\b|\bPRAGMA\b/i.test(all)) return 'sqlite';
  if (/\b(SERIAL|BIGSERIAL|JSONB|TIMESTAMPTZ|CONCURRENTLY|now\(\))|::\w+/i.test(all)) return 'postgresql';
  if (ctx.headPaths.some((p2) => /(^|\/)(supabase|pg|postgres)/i.test(p2))) return 'postgresql';
  return 'unknown';
}

export async function analyzeDatabase(ctx: AnalysisContext): Promise<DatabaseResult> {
  const findings: Finding[] = [];
  const migrations: DbMigration[] = [];
  const schemas: DbSchemaFile[] = [];
  const engines = new Set<DbEngine>();
  const renames: Renames = { tables: new Map(), columns: new Map() };
  const tables = new Map<string, DbTable>();
  const headSchemas: Schema[] = [];
  const sqlTexts: string[] = [];
  let provider: string | undefined;

  // Fichiers changés pertinents, et groupes (dossiers de migrations / schémas) à rejouer.
  const changed = ctx.files.flatMap((f) => {
    const kind = dbKind(f.path, f.status === 'deleted' ? ctx.readBase(f.oldPath ?? f.path) : ctx.readHead(f.path));
    return kind ? [{ f, kind }] : [];
  });
  if (!changed.length) return { engines: [], dialect: 'unknown', migrations: [], schemas: [], tables: [], usages: [], findings: [] };

  const groups = new Map<string, Kind>();
  for (const { kind } of changed) groups.set(`${kind.role}:${kind.parser}:${kind.group}`, kind);

  const touchedPaths = new Set(ctx.files.flatMap((f) => [f.path, f.oldPath ?? f.path]));
  const readSide = (side: 'base' | 'head', p: string) => {
    // Fichier inchangé : même contenu des deux côtés (évite une lecture git par fichier).
    // ponytail: une lecture git par migration inchangée absente du cache ; lire par lot si des dépôts à milliers de migrations le demandent.
    if (side === 'base' && !touchedPaths.has(p)) return ctx.readHead(p) ?? ctx.readBase(p);
    return side === 'base' ? ctx.readBase(p) : ctx.readHead(p);
  };
  const filesOf = (side: 'base' | 'head', kind: Kind) => {
    const paths = side === 'base' ? ctx.basePaths : ctx.headPaths;
    const prefix = kind.group && kind.group !== '.' ? `${kind.group}/` : '';
    const out: { file: string; text: string }[] = [];
    for (const p of paths) {
      if (p !== kind.group && !p.startsWith(prefix)) continue;
      // Le chemin suffit sauf pour les migrations JS/TS (moteur déduit du contenu).
      const byPath = /\.(sql|rb|py|prisma)$/.test(p) ? dbKind(p, undefined) : undefined;
      if (byPath && (byPath.role !== kind.role || byPath.parser !== kind.parser || byPath.group !== kind.group)) continue;
      if (!byPath && !/\.[cm]?[jt]s$/.test(p)) continue;
      const text = readSide(side, p);
      if (text === undefined) continue;
      const k = byPath ?? dbKind(p, text);
      if (k && k.role === kind.role && k.parser === kind.parser && k.group === kind.group) out.push({ file: p, text });
    }
    return out;
  };

  const opsByFile = new Map<string, SchemaOp[]>();
  const changedSchemaFiles: { file: string; status: DbSchemaFile['status']; engine: DbEngine; base: Schema; head: Schema }[] = [];

  for (const kind of [...groups.values()].sort((a, b) => cmp(a.group, b.group))) {
    engines.add(kind.engine);
    if (kind.parser === 'prisma') {
      const b = parsePrisma(filesOf('base', kind));
      const h = parsePrisma(filesOf('head', kind));
      provider = h.provider ?? b.provider ?? provider;
      headSchemas.push(h.schema);
      for (const { f } of changed.filter((c) => c.kind.group === kind.group && c.kind.parser === 'prisma')) {
        changedSchemaFiles.push({ file: f.path, status: f.status === 'deleted' ? 'deleted' : f.status === 'added' ? 'added' : 'modified', engine: 'prisma', base: b.schema, head: h.schema });
      }
      for (const k of new Set([...b.schema.keys(), ...h.schema.keys()])) mergeTables(tables, diffTable(b.schema.get(k), h.schema.get(k), renames));
      continue;
    }
    const sides = (['base', 'head'] as const).map((side) => {
      const ordered = orderFiles(kind, filesOf(side, kind)).map((f) => ({ file: f.file, ops: parseOps(kind, f.file, f.text), text: f.text }));
      if (kind.parser === 'sql' && side === 'head') sqlTexts.push(...ordered.map((o) => o.text));
      return { ordered, schema: replay(ordered) };
    });
    const [base, head] = sides;
    headSchemas.push(head.schema);
    for (const o of head.ordered) collectRenames(o.ops, renames);
    for (const o of head.ordered) opsByFile.set(o.file, o.ops);
    for (const o of base.ordered) if (!opsByFile.has(o.file)) opsByFile.set(o.file, o.ops);
    if (kind.role === 'schema') {
      for (const { f } of changed.filter((c) => c.kind.group === kind.group && c.kind.parser === kind.parser)) {
        changedSchemaFiles.push({ file: f.path, status: f.status === 'deleted' ? 'deleted' : f.status === 'added' ? 'added' : 'modified', engine: kind.engine, base: base.schema, head: head.schema });
      }
    }
    for (const k of new Set([...base.schema.keys(), ...head.schema.keys()])) {
      const bt = base.schema.get(k);
      const ht = head.schema.get(k);
      if (bt?.stub && !ht) continue;
      // Table connue au head par ses seuls ALTER (créée hors du périmètre rejoué) : modifiée, pas ajoutée.
      mergeTables(tables, diffTable(bt ?? (ht?.stub ? { ...emptyTableDef(ht.name), stub: true } : undefined), ht, renames));
    }
  }

  // ── Migrations changées ──
  const newTablesInPr = new Set<string>();
  for (const { f, kind } of changed) {
    if (kind.role !== 'migration') continue;
    const ops = opsByFile.get(f.path) ?? parseOps(kind, f.path, (f.status === 'deleted' ? ctx.readBase(f.oldPath ?? f.path) : ctx.readHead(f.path)) ?? '');
    const status: DbMigration['status'] = f.status === 'deleted' ? 'deleted' : f.status === 'added' ? 'added' : 'modified';
    const mig: DbMigration = { file: f.path, status, engine: kind.engine, operations: ops.map(describe) };
    if (f.oldPath && f.oldPath !== f.path) mig.oldPath = f.oldPath;
    if (!ops.length && status !== 'deleted') mig.unparsed = true;
    migrations.push(mig);
    if (status !== 'deleted') for (const op of ops) if (op.kind === 'create_table' && op.table) newTablesInPr.add(tableKey(op.table));
    // Une migration renommée sans changement de contenu, ou seulement réindentée, n'est pas « modifiée ».
    if ((f.status === 'modified' || (f.status === 'renamed' && f.additions + f.deletions > 0)) && !f.whitespaceOnly) {
      // Info si seuls commentaires / mise en forme changent ; critique si les opérations de schéma (hors ligne et
      // texte d'origine) changent ; sinon (données, corps de fonction, CHECK, format non analysé) avertissement.
      const baseText = ctx.readBase(f.oldPath ?? f.path) ?? '';
      const headText = ctx.readHead(f.path) ?? '';
      const why = tr('Une migration déjà fusionnée a peut-être été appliquée en production : la modifier ne rejouera pas le changement.', 'An already merged migration may have been applied in production: changing it will not replay the change.');
      const after = parseOps(kind, f.path, headText).map(opKey);
      if (migrationBody(kind, baseText) === migrationBody(kind, headText)) {
        findings.push(finding('database', 'info', `migration-modified:${f.path}`, tr(`Migration existante retouchée sans changement de fond : ${path.basename(f.path)}`, `Existing migration touched without substantive change: ${path.basename(f.path)}`), {
          detail: `${tr('Seuls des commentaires ou la mise en forme changent.', 'Only comments or formatting change.')} ${why}`,
          file: f.path,
        }));
      } else if (parseOps(kind, f.oldPath ?? f.path, baseText).map(opKey).join('\n') !== after.join('\n')) {
        findings.push(finding('database', 'critical', `migration-modified:${f.path}`, tr(`Migration existante modifiée : ${path.basename(f.path)}`, `Existing migration changed: ${path.basename(f.path)}`), {
          detail: `${why} ${tr('Créez plutôt une nouvelle migration.', 'Create a new migration instead.')}`,
          file: f.path,
        }));
      } else {
        findings.push(finding('database', 'warning', `migration-modified:${f.path}`, tr(
          `Migration existante modifiée${after.length ? ' sans changement de schéma détecté' : ' (format non analysé)'} : ${path.basename(f.path)}`,
          `Existing migration changed${after.length ? ' without detected schema change' : ' (format not analyzed)'}: ${path.basename(f.path)}`,
        ), {
          detail: tr(
            `${why} ${after.length ? 'Le schéma analysé ne change pas, mais le contenu oui (données, corps de fonction, contrainte CHECK…)' : "Le contenu n'a pas pu être analysé"} : vérifiez ce qui doit encore être appliqué, dans une nouvelle migration au besoin.`,
            `${why} ${after.length ? 'The analyzed schema does not change, but the content does (data, function body, CHECK constraint…)' : 'The content could not be analyzed'}: check what still needs to be applied, in a new migration if needed.`,
          ),
          file: f.path,
        }));
      }
    } else if (status === 'deleted') {
      findings.push(finding('database', 'warning', `migration-deleted:${f.path}`, tr(`Migration supprimée : ${path.basename(f.path)}`, `Migration deleted: ${path.basename(f.path)}`), {
        detail: tr("L'historique des migrations doit rester complet pour reconstruire une base à partir de zéro.", 'The migration history must stay complete to rebuild a database from scratch.'),
        file: f.path,
      }));
    }
  }

  for (const s of changedSchemaFiles) {
    const ops = schemaOps(s.base, s.head, s.file);
    schemas.push({ file: s.file, status: s.status, engine: s.engine, operations: ops.map(describe) });
    opsByFile.set(`schema:${s.file}`, ops);
    for (const op of ops) if (op.kind === 'create_table' && op.table) newTablesInPr.add(tableKey(op.table));
  }

  // ── Tables : touchées + voisines par clé étrangère ──
  const touched = [...tables.values()].filter((t) => t.status !== 'unchanged');
  const touchedKeys = new Set(touched.map((t) => fuzzyKey(t.name)));
  const neighbors = new Set<string>();
  for (const t of touched) for (const fk of t.foreignKeys) neighbors.add(fuzzyKey(fk.refTable));
  for (const t of tables.values()) if (t.foreignKeys.some((fk) => touchedKeys.has(fuzzyKey(fk.refTable)))) neighbors.add(fuzzyKey(t.name));
  const outTables = [...tables.values()]
    .filter((t) => t.status !== 'unchanged' || neighbors.has(fuzzyKey(t.name)) || (t.model && neighbors.has(fuzzyKey(t.model))))
    .map((t) => ({
      ...t,
      model: t.model && t.model !== t.name ? t.model : undefined,
      columns: [...t.columns].sort((a, b) => (a.primaryKey === b.primaryKey ? 0 : a.primaryKey ? -1 : 1)),
      foreignKeys: [...t.foreignKeys].sort((a, b) => cmp(fkKey(a), fkKey(b))),
      indexes: [...t.indexes].sort((a, b) => cmp(a.name, b.name)),
    }))
    .sort((a, b) => STATUS_RANK[b.status] - STATUS_RANK[a.status] || cmp(a.name, b.name));

  // ── Utilisations dans le code applicatif ──
  const code = codeFiles(ctx);
  const usages: DbUsage[] = [];
  const usageOf = (t: DbTable, column?: string, reason?: DbUsage['reason']) => {
    const files = findUsages(code, t, column);
    if (!files.length) return undefined;
    const u: DbUsage = { table: t.name, files: files.slice(0, 10), total: files.length };
    if (column) u.column = column;
    if (reason) u.reason = reason;
    usages.push(u);
    return u;
  };
  const tableByKey = (name: string) => outTables.find((t) => fuzzyKey(t.name) === fuzzyKey(name) || (t.model && fuzzyKey(t.model) === fuzzyKey(name)));
  for (const t of outTables) {
    if (t.status === 'unchanged') continue;
    if (t.status === 'dropped') usageOf(t, undefined, 'removed');
    else usageOf(t);
    for (const c of t.columns) {
      if (c.status === 'removed') usageOf(t, c.name, 'removed');
      if (c.previousName) usageOf(t, c.previousName, 'renamed');
    }
  }
  const usageFor = (table: string, column?: string) =>
    usages.find((u) => fuzzyKey(u.table) === fuzzyKey(tableByKey(table)?.name ?? table) && (column ? u.column && colKey(u.column) === colKey(column) : !u.column && u.reason));

  // ── Constats sur les opérations (migrations d'abord, puis schémas : les doublons sont fusionnés par id) ──
  const dialect = detectDialect(ctx, provider, sqlTexts);
  const opSources: { file: string; ops: SchemaOp[]; isSchema: boolean }[] = [
    ...migrations.filter((m) => m.status !== 'deleted').map((m) => ({ file: m.file, ops: opsByFile.get(m.file) ?? [], isSchema: false })),
    ...schemas.filter((s) => s.status !== 'deleted').map((s) => ({ file: s.file, ops: opsByFile.get(`schema:${s.file}`) ?? [], isSchema: true })),
  ];
  for (const { file, ops, isSchema } of opSources) {
    for (const op of ops) {
      const loc = { file, line: op.line };
      const tKey = op.table ? fuzzyKey(op.table) : '';
      const cKey = op.column ? colKey(op.column) : '';
      const stmt = op.statement ? `\n${op.statement}` : '';
      switch (op.kind) {
        case 'drop_table': {
          const u = usageFor(op.table ?? '');
          findings.push(finding('database', u ? 'critical' : 'warning', `drop-table:${tKey}`, tr(
            `Table supprimée : ${op.table}${u ? ` (encore référencée dans ${u.total} fichier${u.total! > 1 ? 's' : ''})` : ''}`,
            `Table dropped: ${op.table}${u ? ` (still referenced in ${u.total} file${u.total! > 1 ? 's' : ''})` : ''}`,
          ), {
            ...loc,
            detail: (u ? `${tr('Références :', 'References:')} ${u.files.join(', ')}` : tr('Les données de la table seront perdues.', 'The table’s data will be lost.')) + stmt,
          }));
          break;
        }
        case 'drop_column': {
          const u = usageFor(op.table ?? '', op.column);
          findings.push(finding('database', u ? 'critical' : 'warning', `drop-column:${tKey}.${cKey}`, tr(
            `Colonne supprimée : ${op.table}.${op.column}${u ? ` (encore référencée dans ${u.total} fichier${u.total! > 1 ? 's' : ''})` : ''}`,
            `Column dropped: ${op.table}.${op.column}${u ? ` (still referenced in ${u.total} file${u.total! > 1 ? 's' : ''})` : ''}`,
          ), {
            ...loc,
            detail: (u ? `${tr('Références probables :', 'Likely references:')} ${u.files.join(', ')}` : tr('Les données de la colonne seront perdues ; vérifiez qu’aucun code déployé ne la lit encore.', 'The column’s data will be lost; check that no deployed code still reads it.')) + stmt,
          }));
          break;
        }
        case 'add_column': {
          const c = op.def?.column;
          if (c && !c.nullable && c.default === undefined && !c.auto && !c.primaryKey && !newTablesInPr.has(tableKey(op.table ?? ''))) {
            findings.push(finding('database', 'critical', `not-null-no-default:${tKey}.${cKey}`, tr(`Colonne NOT NULL sans valeur par défaut : ${op.table}.${c.name}`, `NOT NULL column without default: ${op.table}.${c.name}`), {
              ...loc,
              detail: `${tr('La migration échouera si la table contient déjà des lignes. Ajoutez un DEFAULT ou procédez en plusieurs étapes.', 'The migration will fail if the table already has rows. Add a DEFAULT or proceed in several steps.')}${stmt}`,
            }));
          }
          break;
        }
        case 'alter_column': {
          const d = op.def;
          if (d?.typeChange) {
            findings.push(finding('database', d.typeChange.lossy ? 'critical' : 'warning', `type-change:${tKey}.${cKey}`, `${tr('Type modifié :', 'Type changed:')} ${op.table}.${op.column} (${d.typeChange.from ?? '?'} → ${d.typeChange.to})`, {
              ...loc,
              detail: (d.typeChange.lossy ? tr('Conversion avec perte possible de données ou refus des valeurs existantes. ', 'Conversion with possible data loss or rejection of existing values. ') : '') + tr('Réécriture de la table et verrou pendant la migration sur un gros volume.', 'Table rewrite and lock during the migration on a large volume.') + stmt,
            }));
          }
          if (d?.nullChange === 'set' && !newTablesInPr.has(tableKey(op.table ?? ''))) {
            findings.push(finding('database', 'warning', `set-not-null:${tKey}.${cKey}`, tr(`Colonne existante passée en NOT NULL : ${op.table}.${op.column}`, `Existing column set to NOT NULL: ${op.table}.${op.column}`), {
              ...loc,
              detail: `${tr('Échoue si des lignes contiennent NULL ; verrouille la table le temps de la vérification.', 'Fails if rows contain NULL; locks the table during the check.')}${stmt}`,
            }));
          }
          break;
        }
        case 'rename_column':
        case 'rename_table': {
          const col = op.kind === 'rename_column';
          // ponytail: pour une table renommée, l'ancien et le nouveau nom se confondent dans la recherche : pas d'usage.
          const u = col ? usageFor(op.table ?? '', op.column) : undefined;
          const target = col ? `${op.table}.${op.column} → ${op.def?.newName}` : `${op.table} → ${op.def?.newName}`;
          findings.push(finding('database', u ? 'critical' : 'warning', `rename:${tKey}.${cKey}`, tr(`${col ? 'Colonne' : 'Table'} renommée : ${target}`, `${col ? 'Column' : 'Table'} renamed: ${target}`), {
            ...loc,
            detail: (u ? tr(`L'ancien nom est encore utilisé dans : ${u.files.join(', ')}. `, `The old name is still used in: ${u.files.join(', ')}. `) : '') + tr("Le code déjà déployé utilisant l'ancien nom cassera pendant le déploiement.", 'Already deployed code using the old name will break during the deployment.') + stmt,
          }));
          break;
        }
        case 'create_index': {
          if (isSchema || op.def?.concurrent || dialect !== 'postgresql' || newTablesInPr.has(tableKey(op.table ?? ''))) break;
          findings.push(finding('database', 'info', `index-lock:${tKey}:${op.index ?? op.detail}`, tr(`Index créé sans CONCURRENTLY sur ${op.table}`, `Index created without CONCURRENTLY on ${op.table}`), {
            ...loc,
            detail: `${tr("Bloque les écritures sur la table pendant la construction de l'index. Sur une table volumineuse, préférez CREATE INDEX CONCURRENTLY.", 'Blocks writes on the table while the index is built. On a large table, prefer CREATE INDEX CONCURRENTLY.')}${stmt}`,
          }));
          break;
        }
        case 'data': {
          const u = op.def?.unbounded;
          if (u) {
            findings.push(finding('database', 'critical', `unbounded:${tKey}:${u}:${op.line ?? 0}`, `${u === 'truncate' ? 'TRUNCATE' : u === 'delete' ? 'DELETE sans WHERE' : 'UPDATE sans WHERE'} sur ${op.table}`, {
              ...loc,
              detail: `Affecte toutes les lignes de la table.${stmt}`,
            }));
          }
          break;
        }
        case 'add_constraint': {
          for (const fk of op.def?.fks ?? []) {
            const t = tableByKey(op.table ?? '');
            const indexed = t?.indexes.some((i) => i.status !== 'removed' && colKey(i.columns[0] ?? '') === colKey(fk.columns[0] ?? '')) || t?.columns.some((c) => c.primaryKey && colKey(c.name) === colKey(fk.columns[0] ?? ''));
            if (!indexed && !isSchema) {
              findings.push(finding('database', 'info', `fk-no-index:${tKey}.${fk.columns.map(colKey).join(',')}`, `${tr('Clé étrangère sans index :', 'Foreign key without index:')} ${op.table}(${fk.columns.join(', ')}) → ${fk.refTable}`, {
                ...loc,
                detail: tr('Les jointures et suppressions en cascade sur cette clé seront lentes sans index.', 'Joins and cascading deletes on this key will be slow without an index.'),
              }));
            }
          }
          break;
        }
      }
    }
  }

  // Clé étrangère ajoutée inline (ADD COLUMN … REFERENCES) : même contrôle d'index.
  for (const t of outTables) {
    if (t.status === 'unchanged' || t.status === 'dropped' || t.status === 'added') continue;
    for (const fk of t.foreignKeys.filter((x) => x.status === 'added')) {
      const indexed = t.indexes.some((i) => i.status !== 'removed' && colKey(i.columns[0] ?? '') === colKey(fk.columns[0] ?? ''));
      if (indexed) continue;
      const src = migrations.find((m) => m.status !== 'deleted' && m.operations.some((o) => o.table && fuzzyKey(o.table) === fuzzyKey(t.name)));
      if (!src) continue;
      findings.push(finding('database', 'info', `fk-no-index:${fuzzyKey(t.name)}.${fk.columns.map(colKey).join(',')}`, `${tr('Clé étrangère sans index :', 'Foreign key without index:')} ${t.name}(${fk.columns.join(', ')}) → ${fk.refTable}`, {
        file: src.file,
        detail: tr('Les jointures et suppressions en cascade sur cette clé seront lentes sans index.', 'Joins and cascading deletes on this key will be slow without an index.'),
      }));
    }
  }

  // Schéma ORM modifié sans nouvelle migration, alors que le dépôt en contient.
  const hasMigrationsInRepo = ctx.headPaths.some((p) => dbKind(p, undefined)?.role === 'migration' || /(^|\/)migrations\/[^/]+\/migration\.sql$/.test(p));
  const addedMigration = migrations.some((m) => m.status === 'added');
  for (const s of schemas) {
    if (s.status === 'deleted' || !s.operations.length || addedMigration || !hasMigrationsInRepo) continue;
    findings.push(finding('database', 'warning', `schema-without-migration:${s.file}`, tr(`Schéma modifié sans nouvelle migration : ${path.basename(s.file)}`, `Schema changed without a new migration: ${path.basename(s.file)}`), {
      file: s.file,
      detail: tr(`${s.operations.length} changement(s) de schéma sans migration associée : la base de production ne suivra pas.`, `${s.operations.length} schema change(s) without a matching migration: the production database will not follow.`),
    }));
  }

  return {
    engines: [...engines].sort(),
    dialect,
    migrations: migrations.sort((a, b) => cmp(a.file, b.file)),
    schemas: schemas.sort((a, b) => cmp(a.file, b.file)),
    tables: outTables,
    usages: usages.sort((a, b) => cmp(a.table, b.table) || cmp(a.column ?? '', b.column ?? '')),
    findings: uniqueFindings(findings),
  };
}

