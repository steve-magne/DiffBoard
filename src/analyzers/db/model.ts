import type { DbOperation, DbOperationKind } from '../../types/index.js';
import { tr } from '../../i18n.js';

// Modèle de schéma en mémoire, commun à tous les moteurs : les parseurs produisent des opérations
// (SchemaOp) que l'on rejoue pour reconstruire le schéma à la base et au head.

export interface ColumnDef {
  name: string;
  type?: string;
  nullable: boolean;
  default?: string;
  primaryKey?: boolean;
  /** Valeur générée par la base (serial, identity, auto_increment, colonne générée). */
  auto?: boolean;
  line?: number;
  file?: string;
}

export interface FkDef {
  name?: string;
  columns: string[];
  refTable: string;
  /** Vide = clé primaire de la table référencée (résolue au rejeu). */
  refColumns: string[];
}

export interface IndexDef {
  name?: string;
  columns: string[];
  unique: boolean;
}

export interface TableDef {
  name: string;
  /** Nom du modèle ORM (Prisma, Django). */
  model?: string;
  columns: ColumnDef[];
  foreignKeys: FkDef[];
  indexes: IndexDef[];
  line?: number;
  file?: string;
  /** Table connue uniquement par des ALTER (créée hors du périmètre rejoué). */
  stub?: boolean;
  /** Fichiers (migrations / schémas) qui la définissent ou la modifient. */
  files: Set<string>;
}

export type Schema = Map<string, TableDef>;

/** Charge utile d'une opération, utilisée pour le rejeu et les constats (jamais exportée dans le rapport). */
export interface OpPayload {
  columns?: ColumnDef[];
  column?: ColumnDef;
  fks?: FkDef[];
  indexes?: IndexDef[];
  pk?: string[];
  newName?: string;
  alter?: { type?: string; nullable?: boolean; default?: string | null };
  constraint?: string;
  /** Clé étrangère désignée par sa cible plutôt que par son nom (Rails `remove_foreign_key :orders, :users`). */
  fkRef?: { refTable?: string; columns?: string[] };
  model?: string;
  ifNotExists?: boolean;
  /** Colonnes visées par la suppression d'un index désigné par ses colonnes (Rails, Knex). */
  columnsRef?: string[];
  /** Index créé sans bloquer les écritures (CONCURRENTLY, algorithm: :concurrently…). */
  concurrent?: boolean;
  /** Index partiel (WHERE). */
  partial?: boolean;
  /** Contrainte ajoutée sans validation des lignes existantes (NOT VALID). */
  notValid?: boolean;
  /** Instruction de données sans WHERE. */
  unbounded?: 'delete' | 'update' | 'truncate';
  /** Renseignés au rejeu (ou par le diff d'un schéma déclaratif). */
  typeChange?: { from?: string; to?: string; lossy: boolean };
  nullChange?: 'set' | 'drop';
}

export interface SchemaOp extends DbOperation {
  def?: OpPayload;
}

export function makeOp(kind: DbOperationKind, detail: string, extra: Partial<SchemaOp> = {}): SchemaOp {
  return { kind, detail, destructive: false, ...extra };
}

/** Opération telle qu'exportée dans le rapport (sans la charge utile interne). */
export function publicOp(op: SchemaOp): DbOperation {
  const { def: _def, ...out } = op;
  return out;
}

// ───────────── Noms ─────────────

const DEFAULT_SCHEMAS = new Set(['public', 'dbo', 'main']);

/** Retire les guillemets d'un identifiant : `"x"`, `` `x` ``, `[x]`. */
export function cleanIdent(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === '`' && s.endsWith('`')))) return s.slice(1, -1).replace(/""/g, '"');
  if (s.length >= 2 && s[0] === '[' && s.endsWith(']')) return s.slice(1, -1);
  return s;
}

/** Nom qualifié normalisé : `"public"."Users"` → `Users`, `auth.users` reste `auth.users`. */
export function qualified(raw: string): string {
  const parts: string[] = [];
  let cur = '';
  let quote = '';
  for (const c of raw.trim()) {
    if (quote) {
      cur += c;
      if (c === quote) quote = '';
    } else if (c === '"' || c === '`' || c === '[') {
      quote = c === '[' ? ']' : c;
      cur += c;
    } else if (c === '.') {
      parts.push(cur);
      cur = '';
    } else if (!/\s/.test(c)) cur += c;
  }
  parts.push(cur);
  const names = parts.map(cleanIdent).filter(Boolean);
  while (names.length > 1 && DEFAULT_SCHEMAS.has(names[0].toLowerCase())) names.shift();
  return names.slice(-2).join('.');
}

export const tableKey = (name: string) => name.toLowerCase();

/** Singulier approximatif (anglais) : users → user, categories → category, addresses → address. */
export function singular(w: string): string {
  if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(ss|sh|ch|x|z|us)es$/.test(w)) return w.slice(0, -2);
  if (/(ss|us|is)$/.test(w)) return w;
  if (/s$/.test(w) && w.length > 2) return w.slice(0, -1);
  return w;
}

export function pluralize(w: string): string {
  if (/[^aeiou]y$/.test(w)) return w.slice(0, -1) + 'ies';
  if (/(s|x|z|ch|sh)$/.test(w)) return w + 'es';
  return w + 's';
}

/** Clé de rapprochement entre moteurs : `User`, `users`, `user` → `user` ; `order_items`, `OrderItem` → `orderitem`. */
export const fuzzyKey = (name: string) => singular(name.toLowerCase().replace(/[^a-z0-9.]/g, ''));

/** Clé de colonne entre moteurs : `user_id` ≡ `userId`. */
export const colKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

export const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
export const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
export const pascal = (s: string) => camel(s).replace(/^./, (c) => c.toUpperCase());

/** Tri déterministe indépendant de la locale. */
export const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ───────────── Types ─────────────

const ALIASES: Record<string, string> = {
  int: 'integer', int4: 'integer', int8: 'bigint', int2: 'smallint', bool: 'boolean', decimal: 'numeric',
  'character varying': 'varchar', character: 'char', 'timestamp without time zone': 'timestamp',
  'timestamp with time zone': 'timestamptz', float8: 'double precision', float4: 'real', serial4: 'serial', serial8: 'bigserial',
};

/** Forme canonique d'un type pour comparer base et head : `NUMERIC(10, 2)` ≡ `decimal(10,2)`. */
export function normType(t: string | undefined): string {
  if (!t) return '';
  const s = t.toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1').trim();
  const m = /^([a-z_][a-z0-9_ ]*?)(\(.*)?$/.exec(s);
  if (!m) return s;
  return (ALIASES[m[1]] ?? m[1]) + (m[2] ?? '');
}

interface Family {
  f: 'int' | 'decimal' | 'float' | 'text' | 'bool' | 'date' | 'timestamp' | 'time' | 'json' | 'uuid' | 'binary' | 'other';
  size?: number;
  scale?: number;
}

const INT_SIZE: Record<string, number> = {
  tinyint: 1, smallint: 2, smallserial: 2, mediumint: 3, integer: 4, serial: 4, int: 4, bigint: 8, bigserial: 8,
};

/** Famille d'un type, tous moteurs confondus (SQL, Prisma, Rails, Django, Knex…). */
function family(type: string): Family {
  const t = normType(type).replace(/\[\]$/, '');
  const m = /^([a-z_ ]+?)\s*(?:\((\d+)(?:,(\d+))?\))?(?: unsigned)?$/.exec(t);
  const name = (m?.[1] ?? t).trim();
  const n1 = m?.[2] ? Number(m[2]) : undefined;
  const n2 = m?.[3] ? Number(m[3]) : undefined;
  if (name === 'tinyint' && n1 === 1) return { f: 'bool' };
  if (name in INT_SIZE) return { f: 'int', size: INT_SIZE[name] };
  if (/^(bigint|biginteger|big_integer|bigautofield|bigintegerfield)$/.test(name)) return { f: 'int', size: 8 };
  if (/^(int|integer|integerfield|autofield|increments|positiveintegerfield)$/.test(name)) return { f: 'int', size: 4 };
  if (/^(numeric|decimal|money|number)$/.test(name)) return { f: 'decimal', size: n1, scale: n2 };
  if (/^(real|float|double|double precision|float8|float4)$/.test(name)) return { f: 'float' };
  if (/^(varchar|char|nvarchar|nchar|string|character varying|varchar2|charfield)$/.test(name)) return { f: 'text', size: n1 };
  if (/^(text|citext|mediumtext|longtext|tinytext|clob|ntext|textfield)$/.test(name)) return { f: 'text' };
  if (/^(boolean|bool|bit)$/.test(name)) return { f: 'bool' };
  if (name === 'date') return { f: 'date' };
  if (/^(timestamp|timestamptz|datetime|datetime2|datetimeoffset|smalldatetime)$/.test(name)) return { f: 'timestamp' };
  if (/^(time|timetz|time with time zone|time without time zone)$/.test(name)) return { f: 'time' };
  if (/^(json|jsonb)$/.test(name)) return { f: 'json' };
  if (/^(uuid|uniqueidentifier)$/.test(name)) return { f: 'uuid' };
  if (/^(bytea|blob|binary|varbinary|bytes|longblob|image)$/.test(name)) return { f: 'binary' };
  return { f: 'other' };
}

/** Conversions sans perte d'une famille vers une autre. */
const SAFE: Record<Family['f'], Family['f'][]> = {
  int: ['decimal', 'float', 'text'], decimal: ['text'], float: ['text'], bool: ['int', 'text'], date: ['timestamp', 'text'],
  timestamp: ['text'], time: ['text'], uuid: ['text'], json: ['text'], text: [], binary: [], other: [],
};

/**
 * Le changement de type peut-il perdre ou refuser des données (réduction, conversion incompatible) ?
 * ponytail: heuristique par familles de types ; un type inconnu n'est jamais signalé.
 */
export function isLossy(from: string, to: string): boolean {
  const a = family(from);
  const b = family(to);
  if (a.f === 'other' || b.f === 'other') return false;
  if (a.f === b.f) {
    if (a.f === 'int') return (b.size ?? 4) < (a.size ?? 4);
    if (a.f === 'text') return b.size !== undefined && (a.size === undefined || b.size < a.size);
    if (a.f === 'decimal') return (a.size !== undefined && b.size !== undefined && b.size < a.size) || (a.scale !== undefined && b.scale !== undefined && b.scale < a.scale);
    return false;
  }
  return !SAFE[a.f].includes(b.f);
}

/** Description lisible d'une colonne : `NUMERIC(10, 2) NOT NULL DEFAULT 0`. */
export function describeColumn(c: Pick<ColumnDef, 'type' | 'nullable' | 'default' | 'primaryKey'>): string {
  const parts = [c.type ?? '?'];
  if (c.primaryKey) parts.push('PK');
  else if (!c.nullable) parts.push('NOT NULL');
  if (c.default !== undefined) parts.push(`DEFAULT ${c.default}`);
  return parts.join(' ');
}

export const sameDefault = (a: string | undefined, b: string | undefined) =>
  (a ?? '').replace(/::[\w ]+$/, '').replace(/\s+/g, '').toLowerCase() === (b ?? '').replace(/::[\w ]+$/, '').replace(/\s+/g, '').toLowerCase();

// ───────────── Rejeu ─────────────

const lower = (xs: string[]) => xs.map((x) => x.toLowerCase());
const sameCols = (a: string[], b: string[]) => lower(a).join(',') === lower(b).join(',');

export function findColumn(t: TableDef, name: string | undefined): ColumnDef | undefined {
  if (!name) return undefined;
  const k = name.toLowerCase();
  // Django désigne une clé étrangère par son champ (`user`) et la colonne s'appelle `user_id`.
  return t.columns.find((c) => c.name.toLowerCase() === k) ?? t.columns.find((c) => c.name.toLowerCase() === `${k}_id`);
}

export function resolveTable(schema: Schema, name: string, model?: string): TableDef | undefined {
  const hit = schema.get(tableKey(name));
  if (hit || !model) return hit;
  const m = model.toLowerCase();
  for (const t of schema.values()) if (t.model?.toLowerCase() === m) return t;
  return undefined;
}

function primaryKeyOf(t: TableDef | undefined): string[] {
  const pk = t?.columns.filter((c) => c.primaryKey).map((c) => c.name) ?? [];
  return pk.length ? pk : ['id'];
}

function addFk(schema: Schema, t: TableDef, fk: FkDef) {
  const refColumns = fk.refColumns.length ? fk.refColumns : primaryKeyOf(resolveTable(schema, fk.refTable) ?? (tableKey(fk.refTable) === tableKey(t.name) ? t : undefined));
  const copy = { ...fk, columns: [...fk.columns], refColumns: [...refColumns] };
  t.foreignKeys = t.foreignKeys.filter((x) => !(sameCols(x.columns, copy.columns) && tableKey(x.refTable) === tableKey(copy.refTable)));
  t.foreignKeys.push(copy);
}

function addIndex(t: TableDef, idx: IndexDef) {
  t.indexes = t.indexes.filter((x) => !(idx.name && x.name?.toLowerCase() === idx.name.toLowerCase()) && !(sameCols(x.columns, idx.columns) && x.unique === idx.unique));
  t.indexes.push({ ...idx, columns: [...idx.columns] });
}

function setPk(t: TableDef, cols: string[]) {
  const keys = lower(cols);
  for (const c of t.columns) {
    c.primaryKey = keys.includes(c.name.toLowerCase());
    if (c.primaryKey) c.nullable = false;
  }
}

function stubTable(schema: Schema, name: string): TableDef {
  const t: TableDef = { name, columns: [], foreignKeys: [], indexes: [], stub: true, files: new Set() };
  schema.set(tableKey(name), t);
  return t;
}

/** Applique une opération au schéma (et complète l'opération : table d'un index, avant → après d'un type). */
export function applyOp(schema: Schema, op: SchemaOp, file?: string): void {
  const d = op.def ?? {};
  const existing = op.table ? resolveTable(schema, op.table, d.model) : undefined;
  const touch = (t: TableDef) => file && t.files.add(file);

  switch (op.kind) {
    case 'create_table': {
      if (!op.table || (existing && d.ifNotExists)) return;
      const t: TableDef = { name: op.table, model: d.model, columns: [], foreignKeys: [], indexes: [], line: op.line, file, files: new Set() };
      touch(t);
      schema.delete(tableKey(existing?.name ?? op.table));
      schema.set(tableKey(op.table), t);
      for (const c of d.columns ?? []) t.columns.push({ ...c, file: c.file ?? file });
      if (d.pk) setPk(t, d.pk);
      for (const idx of d.indexes ?? []) addIndex(t, idx);
      for (const fk of d.fks ?? []) addFk(schema, t, fk);
      return;
    }
    case 'drop_table':
      if (existing) schema.delete(tableKey(existing.name));
      return;
    case 'rename_table': {
      if (!existing || !d.newName) return;
      const old = existing.name;
      schema.delete(tableKey(old));
      existing.name = d.newName;
      touch(existing);
      schema.set(tableKey(d.newName), existing);
      for (const t of schema.values()) for (const fk of t.foreignKeys) if (tableKey(fk.refTable) === tableKey(old)) fk.refTable = d.newName;
      return;
    }
    case 'drop_index':
      if (!op.table) {
        // PostgreSQL : DROP INDEX ne nomme pas la table.
        for (const t of schema.values()) {
          if (t.indexes.some((i) => i.name && op.index && i.name.toLowerCase() === op.index.toLowerCase())) {
            op.table = t.name;
            break;
          }
        }
        if (!op.table) return;
        return applyOp(schema, op, file);
      }
      break;
    case 'data':
    case 'raw':
      return;
  }

  if (!op.table) return;
  const t = existing ?? stubTable(schema, op.table);
  touch(t);

  switch (op.kind) {
    case 'add_column': {
      const c = d.column;
      if (!c) return;
      if (findColumn(t, c.name)) {
        if (d.ifNotExists) return;
        t.columns = t.columns.filter((x) => x.name.toLowerCase() !== c.name.toLowerCase());
      }
      t.columns.push({ ...c, file: c.file ?? file });
      if (c.primaryKey) setPk(t, [...t.columns.filter((x) => x.primaryKey && x !== c).map((x) => x.name), c.name]);
      for (const idx of d.indexes ?? []) addIndex(t, idx);
      for (const fk of d.fks ?? []) addFk(schema, t, fk);
      return;
    }
    case 'drop_column': {
      const c = findColumn(t, op.column);
      if (!c) return;
      op.column = c.name;
      const k = c.name.toLowerCase();
      t.columns = t.columns.filter((x) => x !== c);
      t.foreignKeys = t.foreignKeys.filter((fk) => !lower(fk.columns).includes(k));
      t.indexes = t.indexes.filter((i) => !lower(i.columns).includes(k));
      return;
    }
    case 'alter_column': {
      let c = findColumn(t, op.column);
      if (!c) {
        c = { name: op.column ?? '?', nullable: true };
        t.columns.push(c);
      }
      op.column = c.name;
      const before = { ...c };
      if (d.column) {
        if (d.column.type) c.type = d.column.type;
        c.nullable = d.column.nullable || !!d.column.primaryKey ? d.column.nullable && !d.column.primaryKey : false;
        c.default = d.column.default;
        if (d.column.primaryKey) c.primaryKey = true;
        for (const idx of d.indexes ?? []) addIndex(t, idx);
        for (const fk of d.fks ?? []) addFk(schema, t, fk);
      }
      if (d.alter) {
        if (d.alter.type) c.type = d.alter.type;
        if (d.alter.nullable !== undefined) c.nullable = d.alter.nullable;
        if (d.alter.default === null) delete c.default;
        else if (d.alter.default !== undefined) c.default = d.alter.default;
      }
      annotateAlter(op, t.name, before, c);
      return;
    }
    case 'rename_column': {
      const c = findColumn(t, op.column);
      if (!c || !d.newName) return;
      const old = c.name;
      // Django : renommer le champ `user` renomme la colonne `user_id`.
      const newName = old.toLowerCase() === `${op.column?.toLowerCase()}_id` ? `${d.newName}_id` : d.newName;
      op.column = old;
      c.name = newName;
      const ren = (xs: string[]) => xs.map((x) => (x.toLowerCase() === old.toLowerCase() ? newName : x));
      for (const fk of t.foreignKeys) fk.columns = ren(fk.columns);
      for (const i of t.indexes) i.columns = ren(i.columns);
      for (const o of schema.values()) for (const fk of o.foreignKeys) if (tableKey(fk.refTable) === tableKey(t.name)) fk.refColumns = ren(fk.refColumns);
      return;
    }
    case 'create_index':
      for (const idx of d.indexes ?? []) addIndex(t, idx);
      return;
    case 'drop_index': {
      const name = op.index?.toLowerCase();
      const cols = d.columnsRef;
      t.indexes = t.indexes.filter((i) => !((name && i.name?.toLowerCase() === name) || (!name && cols && sameCols(i.columns, cols))));
      return;
    }
    case 'add_constraint':
      for (const idx of d.indexes ?? []) addIndex(t, idx);
      for (const fk of d.fks ?? []) addFk(schema, t, fk);
      if (d.pk) setPk(t, d.pk);
      return;
    case 'drop_constraint': {
      if (d.fkRef) {
        const { refTable, columns } = d.fkRef;
        t.foreignKeys = t.foreignKeys.filter(
          (fk) => !((!refTable || tableKey(fk.refTable) === tableKey(refTable)) && (!columns?.length || sameCols(fk.columns, columns))),
        );
        return;
      }
      const name = d.constraint?.toLowerCase();
      if (d.pk || name === `${t.name.toLowerCase()}_pkey` || name === 'primary') {
        for (const c of t.columns) c.primaryKey = false;
        return;
      }
      if (!name) return;
      const fkCount = t.foreignKeys.length;
      t.foreignKeys = t.foreignKeys.filter((fk) => fk.name?.toLowerCase() !== name);
      if (t.foreignKeys.length === fkCount) t.indexes = t.indexes.filter((i) => i.name?.toLowerCase() !== name);
      return;
    }
  }
}

/** Complète une opération alter_column avec le détail avant → après calculé au rejeu. */
export function annotateAlter(op: SchemaOp, table: string, before: ColumnDef, after: ColumnDef) {
  const d = (op.def ??= {});
  const changes: string[] = [];
  if (after.type && normType(before.type) !== normType(after.type)) {
    const lossy = !!before.type && isLossy(before.type, after.type);
    d.typeChange = { from: before.type, to: after.type, lossy };
    changes.push(`type ${before.type ?? '?'} → ${after.type}`);
    op.locking = true;
    if (lossy) op.destructive = true;
  }
  if (before.nullable !== after.nullable) {
    d.nullChange = after.nullable ? 'drop' : 'set';
    changes.push(after.nullable ? tr('accepte NULL', 'accepts NULL') : tr('devient NOT NULL', 'becomes NOT NULL'));
    if (!after.nullable) op.locking = true;
  }
  if (!sameDefault(before.default, after.default)) {
    changes.push(after.default === undefined ? tr('valeur par défaut retirée', 'default value removed') : `${tr('valeur par défaut', 'default value')} ${after.default}`);
  }
  if (changes.length) op.detail = `${table}.${after.name} : ${changes.join(', ')}`;
}

export function emptyTableDef(name: string): TableDef {
  return { name, columns: [], foreignKeys: [], indexes: [], files: new Set() };
}

/** Rejoue une suite d'opérations (dans l'ordre) sur un schéma vide. */
export function replay(files: { file: string; ops: SchemaOp[] }[]): Schema {
  const schema: Schema = new Map();
  for (const f of files) for (const op of f.ops) applyOp(schema, op, f.file);
  return schema;
}
