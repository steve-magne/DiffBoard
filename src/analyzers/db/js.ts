import { findCalls, isNullish, isTrue, jsObject, lineIndex, list, literal, matching, parseArgs, scalar, stripComments, upSection, type Call } from './lex.js';
import { makeOp, type ColumnDef, type FkDef, type IndexDef, type SchemaOp } from './model.js';
import { parseSql } from './sql.js';

// Migrations JavaScript / TypeScript : Knex (`knex.schema.createTable`), TypeORM (`queryRunner.query`)
// et Sequelize (`queryInterface.addColumn`).
// ponytail: analyse lexicale des appels ; les noms construits dynamiquement (variables, boucles)
// sont ignorés.

export type JsEngine = 'knex' | 'typeorm' | 'sequelize';

export function jsEngine(text: string): JsEngine | undefined {
  if (/\bMigrationInterface\b|\bqueryRunner\b/.test(text)) return 'typeorm';
  if (/\bqueryInterface\b|\bSequelize\b|\bDataTypes\b/.test(text)) return 'sequelize';
  if (/\bknex\b|\.schema\s*\.\s*(createTable|alterTable|table|dropTable)\b/.test(text)) return 'knex';
  return undefined;
}

// `exports.up = …`, `export (async) function up`, méthode `up(…)`, clé `up: …`, `export const up = async (knex) => …`.
const UP = /\bexports\.up\b|\bexport\s+(?:async\s+)?function\s+up\b|\b(?:async\s+)?up\s*\(|\bup\s*:\s*(?:async\s*)?(?:function|\()|\b(?:const|let|var)\s+up\s*[:=]/;
const DOWN = /\bexports\.down\b|\bexport\s+(?:async\s+)?function\s+down\b|\b(?:public\s+)?(?:async\s+)?down\s*\(|\bdown\s*:\s*(?:async\s*)?(?:function|\()|\b(?:const|let|var)\s+down\s*[:=]/;

/** Moteur d'un fichier JS/TS qui est bien une migration (il définit `up`), sinon undefined. */
export const jsMigrationEngine = (text: string): JsEngine | undefined => (UP.test(text) ? jsEngine(text) : undefined);

const clip = (s: string) => {
  const c = s.replace(/\s+/g, ' ').trim();
  return c.length > 300 ? `${c.slice(0, 299)}…` : c;
};
const str = (raw: string | undefined) => (raw === undefined ? undefined : literal(raw, 'js'));

/** Littéral JS → valeur par défaut lisible (`'x'` garde ses guillemets, `0`, `true`, `knex.fn.now()` → now()). */
function jsDefault(raw: string | undefined): string | undefined {
  if (isNullish(raw)) return undefined;
  const s = raw!.trim();
  if (/fn\.now\(\)|literal\(\s*['"]CURRENT_TIMESTAMP|NOW\b/i.test(s)) return 'now()';
  const lit = literal(s, 'js');
  return lit !== undefined ? `'${lit}'` : s;
}

/** Chaîne d'appels après un appel : `.notNullable().defaultTo(0)` → [{ name, args }]. */
function chain(text: string, from: number): { calls: { name: string; args: string }[]; end: number } {
  const calls: { name: string; args: string }[] = [];
  let i = from;
  for (;;) {
    const m = /^\s*\.\s*(\w+)\s*\(/.exec(text.slice(i));
    if (!m) break;
    const open = i + m[0].length - 1;
    const close = matching(text, open, 'js');
    calls.push({ name: m[1], args: text.slice(open + 1, close) });
    i = close + 1;
  }
  return { calls, end: i };
}

/** Corps et paramètre d'un callback `(table) => { … }` / `function (t) { … }`. */
function callback(raw: string | undefined): { param: string; body: string } | undefined {
  if (!raw) return undefined;
  const m = /^\s*(?:async\s*)?(?:function\s*\w*\s*)?\(?\s*(\w+)[^)=]*\)?\s*(?:=>)?\s*/.exec(raw);
  if (!m) return undefined;
  return { param: m[1], body: raw.slice(m[0].length) };
}

// ───────────── Knex ─────────────

const KNEX_TYPES: Record<string, string> = {
  increments: 'integer', bigIncrements: 'bigint', integer: 'integer', bigInteger: 'bigint', bigint: 'bigint', tinyint: 'tinyint', smallint: 'smallint',
  mediumint: 'mediumint', text: 'text', string: 'varchar', float: 'real', double: 'double precision', decimal: 'numeric', boolean: 'boolean',
  date: 'date', datetime: 'datetime', time: 'time', timestamp: 'timestamp', binary: 'binary', enum: 'enum', enu: 'enum', json: 'json', jsonb: 'jsonb',
  uuid: 'uuid', specificType: '', geometry: 'geometry', point: 'point',
};

interface Built {
  column?: ColumnDef;
  fks: FkDef[];
  indexes: IndexDef[];
  alter: boolean;
}

function knexColumn(method: string, args: string, mods: { name: string; args: string }[], table: string, line: number): Built | undefined {
  const a = parseArgs(args, 'js').pos;
  const name = str(a[0]);
  if (!name) return undefined;
  let type = KNEX_TYPES[method];
  if (method === 'string') type = `varchar(${scalar(a[1], 'js') ?? 255})`;
  if (method === 'decimal' && a[1]) type = `numeric(${a[1].trim()}${a[2] ? `,${a[2].trim()}` : ''})`;
  if (method === 'specificType') type = str(a[1]) ?? 'unknown';
  const column: ColumnDef = { name, type, nullable: true, line };
  if (method === 'increments' || method === 'bigIncrements') Object.assign(column, { primaryKey: true, auto: true, nullable: false });
  const fks: FkDef[] = [];
  const indexes: IndexDef[] = [];
  let alter = false;
  let ref: FkDef | undefined;
  for (const m of mods) {
    const first = parseArgs(m.args, 'js').pos[0];
    if (m.name === 'notNullable') column.nullable = false;
    else if (m.name === 'nullable') column.nullable = true;
    else if (m.name === 'defaultTo') column.default = jsDefault(first);
    else if (m.name === 'primary') (column.primaryKey = true), (column.nullable = false);
    else if (m.name === 'unique') indexes.push({ columns: [name], unique: true });
    else if (m.name === 'index') indexes.push({ name: str(first), columns: [name], unique: false });
    else if (m.name === 'unsigned') column.type += ' unsigned';
    else if (m.name === 'alter') alter = true;
    else if (m.name === 'references') {
      const target = str(first) ?? '';
      const dot = target.lastIndexOf('.');
      ref = { columns: [name], refTable: dot > 0 ? target.slice(0, dot) : '', refColumns: [dot > 0 ? target.slice(dot + 1) : target] };
      fks.push(ref);
    } else if (m.name === 'inTable' && ref) ref.refTable = str(first) ?? ref.refTable;
  }
  // `.references('id')` sans `.inTable()` : cible inconnue, on l'abandonne.
  return { column, fks: fks.filter((f) => f.refTable), indexes, alter };
}

function knexBuilder(text: string, call: Call, table: string, creating: boolean, lineOf: (i: number) => number, ops: SchemaOp[], def?: SchemaOp['def']) {
  const args = parseArgs(call.args, 'js').pos;
  const cb = callback(args[args.length - 1]);
  if (!cb) return;
  const bodyStart = call.args.indexOf(cb.body) + call.index + call.args.length - call.args.length;
  void bodyStart;
  const offset = text.indexOf(cb.body, call.index);
  for (const c of findCalls(cb.body, new RegExp(`\\b${cb.param}\\.(\\w+)`), 'js')) {
    const line = lineOf(offset + c.index);
    const { calls: mods } = chain(cb.body, c.end);
    const statement = clip(cb.body.slice(c.index, chain(cb.body, c.end).end));
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line, statement, table, ...extra });
    const a = parseArgs(c.args, 'js').pos;
    if (c.name in KNEX_TYPES) {
      const built = knexColumn(c.name, c.args, mods, table, line);
      if (!built?.column) continue;
      if (creating && def) {
        def.columns!.push(built.column);
        def.fks!.push(...built.fks);
        def.indexes!.push(...built.indexes);
      } else ops.push(mk(built.alter ? 'alter_column' : 'add_column', { column: built.column.name, def: { column: built.column, fks: built.fks, indexes: built.indexes } }));
    } else if (c.name === 'timestamps') {
      const notNull = isTrue(a[1]) || mods.some((m) => m.name === 'notNullable');
      const cols = ['created_at', 'updated_at'].map((n): ColumnDef => ({ name: n, type: 'timestamp', nullable: !notNull, default: isTrue(a[1]) ? 'now()' : undefined, line }));
      if (creating && def) def.columns!.push(...cols);
      else for (const col of cols) ops.push(mk('add_column', { column: col.name, def: { column: col } }));
    } else if (c.name === 'primary') {
      const cols = list(a[0], 'js');
      if (creating && def) def.pk = cols;
      else ops.push(mk('add_constraint', { def: { pk: cols } }));
    } else if (c.name === 'index' || c.name === 'unique') {
      const idx: IndexDef = { name: str(a[1]) ?? str(jsObject(a[1])?.indexName), columns: list(a[0], 'js'), unique: c.name === 'unique' };
      if (creating && def) def.indexes!.push(idx);
      else ops.push(mk('create_index', { index: idx.name, def: { indexes: [idx], concurrent: false } }));
    } else if (c.name === 'foreign') {
      const ref = mods.find((m) => m.name === 'references');
      const inTable = mods.find((m) => m.name === 'inTable');
      const target = str(ref ? parseArgs(ref.args, 'js').pos[0] : undefined) ?? '';
      const dot = target.lastIndexOf('.');
      const refTable = inTable ? str(parseArgs(inTable.args, 'js').pos[0]) : dot > 0 ? target.slice(0, dot) : undefined;
      if (!refTable) continue;
      const fk: FkDef = { columns: list(a[0], 'js'), refTable, refColumns: list(dot > 0 && !inTable ? `'${target.slice(dot + 1)}'` : `'${target}'`, 'js') };
      if (creating && def) def.fks!.push(fk);
      else ops.push(mk('add_constraint', { def: { fks: [fk] } }));
    } else if (!creating) {
      if (c.name === 'dropColumn' || c.name === 'dropColumns') for (const p of a) {
        const n = str(p);
        if (n) ops.push(mk('drop_column', { column: n, destructive: true }));
      }
      else if (c.name === 'renameColumn' && a.length >= 2) ops.push(mk('rename_column', { column: str(a[0]), def: { newName: str(a[1]) } }));
      else if (c.name === 'setNullable') ops.push(mk('alter_column', { column: str(a[0]), def: { alter: { nullable: true } } }));
      else if (c.name === 'dropNullable') ops.push(mk('alter_column', { column: str(a[0]), def: { alter: { nullable: false } } }));
      else if (c.name === 'dropTimestamps') for (const n of ['created_at', 'updated_at']) ops.push(mk('drop_column', { column: n, destructive: true }));
      else if (c.name === 'dropIndex' || c.name === 'dropUnique') ops.push(mk('drop_index', { index: str(a[1]), def: { columnsRef: list(a[0], 'js') } }));
      else if (c.name === 'dropForeign') ops.push(mk('drop_constraint', { def: str(a[1]) ? { constraint: str(a[1]) } : { fkRef: { columns: list(a[0], 'js') } } }));
      else if (c.name === 'dropPrimary') ops.push(mk('drop_constraint', { def: { pk: [] } }));
    }
  }
}

function parseKnex(text: string): SchemaOp[] {
  const lineOf = lineIndex(text);
  const ops: SchemaOp[] = [];
  const re = /\.\s*(createTable|createTableIfNotExists|alterTable|table|dropTable|dropTableIfExists|renameTable|raw|dropColumn)/;
  let end = 0;
  for (const c of findCalls(text, re, 'js', lineOf)) {
    if (c.index < end) continue;
    const args = parseArgs(c.args, 'js').pos;
    const table = str(args[0]);
    const statement = clip(text.slice(c.index + 1, c.end));
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line: c.line, statement, table, ...extra });
    if (c.name === 'raw') {
      const sql = str(args[0]);
      if (sql) ops.push(...parseSql(sql, { line: c.line }));
      end = c.end;
      continue;
    }
    if (!table) continue;
    end = c.end;
    if (c.name === 'createTable' || c.name === 'createTableIfNotExists') {
      const op = mk('create_table', { def: { columns: [], fks: [], indexes: [], ifNotExists: c.name === 'createTableIfNotExists' } });
      knexBuilder(text, c, table, true, lineOf, ops, op.def);
      if (!op.def!.pk?.length) op.def!.pk = op.def!.columns!.filter((x) => x.primaryKey).map((x) => x.name);
      ops.push(op);
    } else if (c.name === 'alterTable' || c.name === 'table') knexBuilder(text, c, table, false, lineOf, ops);
    else if (c.name === 'dropTable' || c.name === 'dropTableIfExists') ops.push(mk('drop_table', { destructive: true }));
    else if (c.name === 'renameTable') ops.push(mk('rename_table', { def: { newName: str(args[1]) } }));
  }
  // Données : knex('users').update(…) / .del() / .insert(…)
  for (const c of findCalls(text, /\bknex|\btrx|\bdb/, 'js', lineOf)) {
    const table = str(parseArgs(c.args, 'js').pos[0]);
    if (!table) continue;
    const { calls } = chain(text, c.end);
    const action = calls.find((x) => /^(update|del|delete|insert|truncate)$/.test(x.name));
    if (!action) continue;
    const bounded = calls.some((x) => /^where/.test(x.name));
    const unbounded = action.name === 'truncate' ? 'truncate' : action.name === 'insert' || bounded ? undefined : action.name === 'update' ? 'update' : 'delete';
    ops.push(makeOp('data', '', { line: c.line, table, statement: clip(text.slice(c.index, chain(text, c.end).end)), destructive: !!unbounded, def: unbounded ? { unbounded } : {} }));
  }
  return ops;
}

// ───────────── TypeORM ─────────────

function newObject(raw: string | undefined): Record<string, string> | undefined {
  if (!raw) return undefined;
  const m = /^\s*new\s+\w+\s*\(([\s\S]*)\)\s*$/.exec(raw);
  return jsObject(m ? m[1] : raw);
}

function typeormColumn(o: Record<string, string>, line: number): ColumnDef | undefined {
  const name = str(o.name);
  if (!name) return undefined;
  const length = scalar(o.length, 'js');
  const c: ColumnDef = { name, type: (str(o.type) ?? '?') + (length ? `(${length})` : ''), nullable: isTrue(o.isNullable), line };
  if (isTrue(o.isPrimary)) (c.primaryKey = true), (c.nullable = false);
  if (isTrue(o.isGenerated)) c.auto = true;
  if (o.default !== undefined) c.default = jsDefault(o.default);
  return c;
}

function parseTypeorm(text: string): SchemaOp[] {
  const lineOf = lineIndex(text);
  const ops: SchemaOp[] = [];
  const re = /\b\w+\.(query|createTable|dropTable|addColumn|addColumns|dropColumn|dropColumns|renameColumn|renameTable|changeColumn|createIndex|dropIndex|createForeignKey|dropForeignKey)/;
  for (const c of findCalls(text, re, 'js', lineOf)) {
    const a = parseArgs(c.args, 'js').pos;
    const statement = clip(text.slice(c.index, c.end));
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line: c.line, statement, ...extra });
    const table = str(a[0]);
    switch (c.name) {
      case 'query': {
        const sql = str(a[0]);
        if (sql) ops.push(...parseSql(sql, { line: c.line }));
        break;
      }
      case 'createTable': {
        const o = newObject(a[0]);
        const name = str(o?.name);
        if (!name) break;
        const columns: ColumnDef[] = [];
        const raw = o!.columns?.trim();
        if (raw?.startsWith('[')) {
          for (const item of raw.slice(1, -1).split(/},\s*{/)) {
            const obj = jsObject(`{${item.replace(/^\s*{/, '').replace(/}\s*$/, '')}}`);
            const col = obj && typeormColumn(obj, c.line);
            if (col) columns.push(col);
          }
        }
        ops.push(mk('create_table', { table: name, def: { columns, pk: columns.filter((x) => x.primaryKey).map((x) => x.name), fks: [], indexes: [] } }));
        break;
      }
      case 'dropTable':
        if (table) ops.push(mk('drop_table', { table, destructive: true }));
        break;
      case 'addColumn': {
        const o = newObject(a[1]);
        const col = o && typeormColumn(o, c.line);
        if (table && col) ops.push(mk('add_column', { table, column: col.name, def: { column: col } }));
        break;
      }
      case 'changeColumn': {
        const o = newObject(a[2]);
        const col = o && typeormColumn(o, c.line);
        const from = str(a[1]) ?? str(newObject(a[1])?.name);
        if (!table || !col || !from) break;
        if (from !== col.name) ops.push(mk('rename_column', { table, column: from, def: { newName: col.name } }));
        ops.push(mk('alter_column', { table, column: col.name, def: { column: col } }));
        break;
      }
      case 'dropColumn': {
        const col = str(a[1]) ?? str(newObject(a[1])?.name);
        if (table && col) ops.push(mk('drop_column', { table, column: col, destructive: true }));
        break;
      }
      case 'renameColumn':
        if (table && a.length >= 3) ops.push(mk('rename_column', { table, column: str(a[1]), def: { newName: str(a[2]) } }));
        break;
      case 'renameTable':
        if (table && a[1]) ops.push(mk('rename_table', { table, def: { newName: str(a[1]) } }));
        break;
      case 'createIndex': {
        const o = newObject(a[1]);
        if (!table || !o) break;
        const name = str(o.name);
        ops.push(mk('create_index', { table, index: name, def: { indexes: [{ name, columns: list(o.columnNames, 'js'), unique: isTrue(o.isUnique) }], concurrent: isTrue(o.isConcurrent) } }));
        break;
      }
      case 'dropIndex':
        if (table) ops.push(mk('drop_index', { table, index: str(a[1]) }));
        break;
      case 'createForeignKey': {
        const o = newObject(a[1]);
        const refTable = str(o?.referencedTableName);
        if (table && o && refTable) ops.push(mk('add_constraint', { table, def: { fks: [{ name: str(o.name), columns: list(o.columnNames, 'js'), refTable, refColumns: list(o.referencedColumnNames, 'js') }] } }));
        break;
      }
      case 'dropForeignKey':
        if (table) ops.push(mk('drop_constraint', { table, def: { constraint: str(a[1]) } }));
        break;
    }
  }
  return ops;
}

// ───────────── Sequelize ─────────────

/** `Sequelize.STRING(50)` / `DataTypes.DECIMAL(10, 2)` → `varchar(50)` / `numeric(10,2)`. */
function seqType(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = /(?:^|\.)([A-Z][A-Z0-9_]*)\s*(?:\(([^)]*)\))?\s*$/.exec(raw.trim());
  if (!m) return undefined;
  const args = m[2]?.split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
  const base: Record<string, string> = { STRING: 'varchar', DATE: 'timestamptz', DATEONLY: 'date', DOUBLE: 'double precision', DECIMAL: 'numeric', CHAR: 'char' };
  const name = base[m[1]] ?? m[1].toLowerCase();
  if (m[1] === 'STRING' && !args?.length) return 'varchar(255)';
  return args?.length ? `${name}(${args.join(',')})` : name;
}

function seqColumn(name: string, raw: string, line: number): { column: ColumnDef; fks: FkDef[]; indexes: IndexDef[] } {
  const o = jsObject(raw);
  if (!o) return { column: { name, type: seqType(raw), nullable: true, line }, fks: [], indexes: [] };
  const column: ColumnDef = { name: str(o.field) ?? name, type: seqType(o.type), nullable: o.allowNull === undefined ? true : isTrue(o.allowNull), line };
  if (isTrue(o.primaryKey)) (column.primaryKey = true), (column.nullable = false);
  if (isTrue(o.autoIncrement)) column.auto = true;
  if (o.defaultValue !== undefined) column.default = jsDefault(o.defaultValue);
  const fks: FkDef[] = [];
  const ref = jsObject(o.references);
  const refTable = str(ref?.model) ?? str(jsObject(ref?.model)?.tableName);
  if (refTable) fks.push({ columns: [column.name], refTable, refColumns: str(ref?.key) ? [str(ref!.key)!] : [] });
  const indexes: IndexDef[] = isTrue(o.unique) ? [{ columns: [column.name], unique: true }] : [];
  return { column, fks, indexes };
}

function parseSequelize(text: string): SchemaOp[] {
  const lineOf = lineIndex(text);
  const ops: SchemaOp[] = [];
  const re = /\b\w+\.(createTable|dropTable|renameTable|addColumn|removeColumn|renameColumn|changeColumn|addIndex|removeIndex|addConstraint|removeConstraint|bulkInsert|bulkDelete|bulkUpdate|query)/;
  for (const c of findCalls(text, re, 'js', lineOf)) {
    const a = parseArgs(c.args, 'js').pos;
    const statement = clip(text.slice(c.index, c.end));
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line: c.line, statement, ...extra });
    const table = str(a[0]) ?? str(jsObject(a[0])?.tableName);
    switch (c.name) {
      case 'query': {
        const sql = str(a[0]);
        if (sql) ops.push(...parseSql(sql, { line: c.line }));
        break;
      }
      case 'createTable': {
        const o = jsObject(a[1]);
        if (!table || !o) break;
        const columns: ColumnDef[] = [];
        const fks: FkDef[] = [];
        const indexes: IndexDef[] = [];
        for (const [name, raw] of Object.entries(o)) {
          const col = seqColumn(name, raw, c.line);
          columns.push(col.column);
          fks.push(...col.fks);
          indexes.push(...col.indexes);
        }
        ops.push(mk('create_table', { table, def: { columns, fks, indexes, pk: columns.filter((x) => x.primaryKey).map((x) => x.name) } }));
        break;
      }
      case 'dropTable':
        if (table) ops.push(mk('drop_table', { table, destructive: true }));
        break;
      case 'renameTable':
        if (table && a[1]) ops.push(mk('rename_table', { table, def: { newName: str(a[1]) } }));
        break;
      case 'addColumn':
      case 'changeColumn': {
        const name = str(a[1]);
        if (!table || !name || !a[2]) break;
        const col = seqColumn(name, a[2], c.line);
        ops.push(mk(c.name === 'addColumn' ? 'add_column' : 'alter_column', { table, column: col.column.name, def: { column: col.column, fks: col.fks, indexes: col.indexes } }));
        break;
      }
      case 'removeColumn':
        if (table && str(a[1])) ops.push(mk('drop_column', { table, column: str(a[1]), destructive: true }));
        break;
      case 'renameColumn':
        if (table && a.length >= 3) ops.push(mk('rename_column', { table, column: str(a[1]), def: { newName: str(a[2]) } }));
        break;
      case 'addIndex': {
        if (!table) break;
        const opts = jsObject(a[1]) ?? jsObject(a[2]) ?? {};
        const columns = a[1]?.trim().startsWith('[') ? list(a[1], 'js') : list(opts.fields, 'js');
        const name = str(opts.name);
        ops.push(mk('create_index', { table, index: name, def: { indexes: [{ name, columns, unique: isTrue(opts.unique) }], concurrent: isTrue(opts.concurrently) } }));
        break;
      }
      case 'removeIndex':
        if (table) ops.push(mk('drop_index', { table, index: str(a[1]), def: { columnsRef: a[1]?.trim().startsWith('[') ? list(a[1], 'js') : undefined } }));
        break;
      case 'addConstraint': {
        const o = jsObject(a[1]);
        if (!table || !o) break;
        const type = (str(o.type) ?? '').toLowerCase();
        const fields = list(o.fields, 'js');
        const name = str(o.name);
        if (type === 'foreign key') {
          const ref = jsObject(o.references);
          const refTable = str(ref?.table);
          if (refTable) ops.push(mk('add_constraint', { table, def: { fks: [{ name, columns: fields, refTable, refColumns: str(ref?.field) ? [str(ref!.field)!] : [] }], constraint: name } }));
        } else if (type === 'unique') ops.push(mk('add_constraint', { table, def: { indexes: [{ name, columns: fields, unique: true }], constraint: name } }));
        else if (type === 'primary key') ops.push(mk('add_constraint', { table, def: { pk: fields, constraint: name } }));
        break;
      }
      case 'removeConstraint':
        if (table && str(a[1])) ops.push(mk('drop_constraint', { table, def: { constraint: str(a[1]) } }));
        break;
      case 'bulkInsert':
        if (table) ops.push(mk('data', { table }));
        break;
      case 'bulkDelete':
      case 'bulkUpdate': {
        if (!table) break;
        const where = c.name === 'bulkDelete' ? a[1] : a[2];
        const unbounded = isNullish(where) || /^\{\s*\}$/.test(where!.trim());
        ops.push(mk('data', { table, destructive: unbounded, def: unbounded ? { unbounded: c.name === 'bulkDelete' ? 'delete' : 'update' } : {} }));
        break;
      }
    }
  }
  return ops;
}

/** Opérations d'une migration JS/TS (partie `up` uniquement). */
export function parseJsMigration(source: string, engine: JsEngine): SchemaOp[] {
  const text = upSection(stripComments(source, 'js'), UP, DOWN);
  try {
    if (engine === 'knex') return parseKnex(text);
    if (engine === 'typeorm') return parseTypeorm(text);
    return parseSequelize(text);
  } catch {
    return [];
  }
}
