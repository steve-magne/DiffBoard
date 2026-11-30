import { findCalls, isNullish, isTrue, lineIndex, list, literal, matching, parseArgs, scalar, splitTop, stripComments, upSection, type Args } from './lex.js';
import { makeOp, type ColumnDef, type FkDef, type IndexDef, type SchemaOp } from './model.js';
import { parseSql } from './sql.js';
import { tr } from '../../i18n.js';

// Migrations Python : Django (`operations = [migrations.AddField(…)]`) et Alembic (`op.add_column(…)`).
// ponytail: lecture des appels par analyse lexicale ; les champs calculés dynamiquement (boucles,
// variables) ne sont pas suivis.

const clip = (s: string) => {
  const c = s.replace(/\s+/g, ' ').trim();
  return c.length > 300 ? `${c.slice(0, 299)}…` : c;
};

/** `models.CharField(max_length=10)` → { type: 'CharField', args }. */
function ctor(raw: string | undefined): { type: string; args: Args } | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  const m = /^((?:[\w]+\.)*)(\w+)\s*\(/.exec(s);
  if (!m) {
    const bare = /^(?:[\w]+\.)*(\w+)$/.exec(s);
    return bare ? { type: bare[1], args: { pos: [], kw: {} } } : undefined;
  }
  const open = m[0].length - 1;
  return { type: m[2], args: parseArgs(s.slice(open + 1, matching(s, open, 'py')), 'py') };
}

const str = (raw: string | undefined) => scalar(raw, 'py');

// ───────────── Django ─────────────

const DJANGO_TYPES: Record<string, string> = {
  AutoField: 'integer', BigAutoField: 'bigint', SmallAutoField: 'smallint', IntegerField: 'integer', BigIntegerField: 'bigint',
  SmallIntegerField: 'smallint', PositiveIntegerField: 'integer', PositiveBigIntegerField: 'bigint', PositiveSmallIntegerField: 'smallint',
  FloatField: 'double precision', BooleanField: 'boolean', NullBooleanField: 'boolean', TextField: 'text', DateField: 'date',
  DateTimeField: 'timestamp', TimeField: 'time', DurationField: 'interval', UUIDField: 'uuid', JSONField: 'jsonb', BinaryField: 'bytea',
  GenericIPAddressField: 'inet', IPAddressField: 'inet', FileField: 'varchar(100)', ImageField: 'varchar(100)', FilePathField: 'varchar(100)',
};
const DJANGO_VARCHAR: Record<string, number> = { CharField: 255, EmailField: 254, SlugField: 50, URLField: 200 };

interface DjangoField {
  column?: ColumnDef;
  fk?: FkDef;
  indexes: IndexDef[];
}

/** Nom de table Django : `app_model`, sauf `db_table`. */
export const djangoTable = (app: string, model: string) => `${app}_${model.toLowerCase()}`;

function djangoTarget(raw: string | undefined, app: string): string | undefined {
  if (!raw) return undefined;
  if (/AUTH_USER_MODEL/.test(raw)) return 'auth_user';
  const target = str(raw);
  if (!target) return undefined;
  const [a, m] = target.includes('.') ? target.split('.') : [app, target];
  return djangoTable(a, m);
}

function djangoField(name: string, raw: string, app: string, line: number): DjangoField {
  const f = ctor(raw);
  if (!f) return { indexes: [] };
  const { kw, pos } = f.args;
  if (f.type === 'ManyToManyField') return { indexes: [] }; // ponytail: table de jointure non modélisée.
  const isFk = f.type === 'ForeignKey' || f.type === 'OneToOneField';
  const colName = str(kw.db_column) ?? (isFk ? `${name}_id` : name);
  let type = DJANGO_TYPES[f.type];
  if (f.type in DJANGO_VARCHAR) type = `varchar(${str(kw.max_length) ?? DJANGO_VARCHAR[f.type]})`;
  if (f.type === 'DecimalField') type = `numeric(${str(kw.max_digits) ?? '?'},${str(kw.decimal_places) ?? '?'})`;
  if (isFk) type = 'bigint';
  const column: ColumnDef = { name: colName, type: type ?? f.type, nullable: isTrue(kw.null), line };
  if (/AutoField$/.test(f.type)) (column.auto = true), (column.primaryKey = true);
  if (isTrue(kw.primary_key)) column.primaryKey = true;
  if (column.primaryKey) column.nullable = false;
  if (kw.default !== undefined && !isNullish(kw.default)) column.default = literal(kw.default, 'py') !== undefined ? `'${literal(kw.default, 'py')}'` : kw.default.trim();
  // auto_now(_add) : Django fournit la valeur, l'ajout d'une colonne NOT NULL reste possible.
  if (isTrue(kw.auto_now) || isTrue(kw.auto_now_add)) column.default ??= 'now()';
  const indexes: IndexDef[] = [];
  if (isTrue(kw.unique) || f.type === 'OneToOneField') indexes.push({ columns: [colName], unique: true });
  else if (isTrue(kw.db_index) || (isFk && kw.db_index?.trim() !== 'False') || f.type === 'SlugField') indexes.push({ columns: [colName], unique: false });
  const target = isFk ? djangoTarget(kw.to ?? pos[0], app) : undefined;
  const fk = target && kw.db_constraint?.trim() !== 'False' ? { columns: [colName], refTable: target, refColumns: str(kw.to_field) ? [str(kw.to_field)!] : [] } : undefined;
  return { column, fk, indexes };
}

const DJANGO_OPS =
  /\b(?:migrations\.|operations\.)?(CreateModel|DeleteModel|RenameModel|AlterModelTable|AddField|RemoveField|AlterField|RenameField|AddIndex|AddIndexConcurrently|RemoveIndex|RemoveIndexConcurrently|RenameIndex|AddConstraint|RemoveConstraint|RunSQL|RunPython|CreateExtension|HStoreExtension|TrigramExtension|UnaccentExtension|BtreeGinExtension|CITextExtension|CryptoExtension)/;

/** Application Django d'une migration : `shop/migrations/0002_x.py` → `shop`. */
export function djangoApp(path: string): string {
  const parts = path.split('/');
  const i = parts.lastIndexOf('migrations');
  return i > 0 ? parts[i - 1] : 'app';
}

export function parseDjango(source: string, path: string): SchemaOp[] {
  const app = djangoApp(path);
  const text = stripComments(source, 'py');
  const lineOf = lineIndex(text);
  const start = /\boperations\s*=\s*\[/.exec(text);
  if (!start) return [];
  const open = start.index + start[0].length - 1;
  const body = text.slice(0, matching(text, open, 'py'));
  const ops: SchemaOp[] = [];
  let end = open;
  const tables = new Map<string, string>(); // modèle → db_table (dans ce fichier)
  const tableOf = (model: string | undefined) => (model ? (tables.get(model.toLowerCase()) ?? djangoTable(app, model)) : undefined);

  for (const c of findCalls(body, DJANGO_OPS, 'py', lineOf)) {
    if (c.index < end) continue; // appel imbriqué
    end = c.end;
    const { kw, pos } = parseArgs(c.args, 'py');
    const statement = clip(body.slice(c.index, c.end));
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line: c.line, statement, ...extra });
    const modelName = str(kw.model_name ?? kw.name ?? pos[0]);
    const table = tableOf(modelName);
    const model = modelName?.toLowerCase();
    try {
      switch (c.name) {
        case 'CreateModel': {
          const options = kw.options ?? pos[2];
          const dbTable = options ? str(/['"]db_table['"]\s*:\s*([^,}]+)/.exec(options)?.[1]) : undefined;
          if (dbTable && modelName) tables.set(modelName.toLowerCase(), dbTable);
          const name = tableOf(modelName)!;
          const columns: ColumnDef[] = [];
          const fks: FkDef[] = [];
          const indexes: IndexDef[] = [];
          const fieldsRaw = (kw.fields ?? pos[1] ?? '').trim();
          for (const tuple of splitTop(fieldsRaw.slice(1, -1), 'py')) {
            const parts = splitTop(tuple.trim().slice(1, -1), 'py');
            const fname = str(parts[0]);
            if (!fname || !parts[1]) continue;
            const f = djangoField(fname, parts[1], app, c.line);
            if (f.column) columns.push(f.column);
            if (f.fk) fks.push(f.fk);
            indexes.push(...f.indexes);
          }
          ops.push(mk('create_table', { table: name, def: { columns, fks, indexes, model: modelName, pk: columns.filter((x) => x.primaryKey).map((x) => x.name) } }));
          break;
        }
        case 'DeleteModel':
          if (table) ops.push(mk('drop_table', { table, destructive: true, def: { model } }));
          break;
        case 'RenameModel': {
          const oldName = str(kw.old_name ?? pos[0]);
          const newName = str(kw.new_name ?? pos[1]);
          if (oldName && newName) ops.push(mk('rename_table', { table: tableOf(oldName), def: { newName: djangoTable(app, newName), model: oldName.toLowerCase() } }));
          break;
        }
        case 'AlterModelTable': {
          const newName = str(kw.table ?? pos[1]);
          if (table && newName) ops.push(mk('rename_table', { table, def: { newName, model } }));
          break;
        }
        case 'AddField':
        case 'AlterField': {
          const fname = str(kw.name ?? pos[1]);
          const raw = kw.field ?? pos[2];
          if (!table || !fname || !raw) break;
          const f = djangoField(fname, raw, app, c.line);
          if (!f.column) break;
          const kind = c.name === 'AddField' ? 'add_column' : 'alter_column';
          ops.push(mk(kind, { table, column: f.column.name, def: { column: f.column, fks: f.fk ? [f.fk] : [], indexes: f.indexes, model } }));
          break;
        }
        case 'RemoveField': {
          const fname = str(kw.name ?? pos[1]);
          if (table && fname) ops.push(mk('drop_column', { table, column: fname, destructive: true, def: { model } }));
          break;
        }
        case 'RenameField': {
          const oldName = str(kw.old_name ?? pos[1]);
          const newName = str(kw.new_name ?? pos[2]);
          if (table && oldName && newName) ops.push(mk('rename_column', { table, column: oldName, def: { newName, model } }));
          break;
        }
        case 'AddIndex':
        case 'AddIndexConcurrently': {
          const idx = ctor(kw.index ?? pos[1]);
          if (!table || !idx) break;
          const columns = list(idx.args.kw.fields, 'py').map((x) => x.replace(/^-/, ''));
          const name = str(idx.args.kw.name);
          ops.push(mk('create_index', { table, index: name, def: { indexes: [{ name, columns, unique: false }], concurrent: c.name === 'AddIndexConcurrently', model } }));
          break;
        }
        case 'RemoveIndex':
        case 'RemoveIndexConcurrently': {
          const name = str(kw.name ?? pos[1]);
          if (table && name) ops.push(mk('drop_index', { table, index: name, def: { model } }));
          break;
        }
        case 'AddConstraint': {
          const cons = ctor(kw.constraint ?? pos[1]);
          if (!table || !cons) break;
          if (cons.type === 'UniqueConstraint') {
            const name = str(cons.args.kw.name);
            ops.push(mk('add_constraint', { table, def: { indexes: [{ name, columns: list(cons.args.kw.fields, 'py'), unique: true }], constraint: name, model } }));
          }
          break;
        }
        case 'RemoveConstraint': {
          const name = str(kw.name ?? pos[1]);
          if (table && name) ops.push(mk('drop_constraint', { table, def: { constraint: name, model } }));
          break;
        }
        case 'RunSQL': {
          const raw = kw.sql ?? pos[0];
          const sqls = raw?.trim().startsWith('[') || raw?.trim().startsWith('(') ? list(raw, 'py') : [literal(raw, 'py')];
          for (const sql of sqls) if (sql) ops.push(...parseSql(sql, { line: c.line }));
          break;
        }
        case 'RunPython':
          ops.push(mk('data', { detail: tr('RunPython : migration de données en Python', 'RunPython: data migration in Python') }));
          break;
        default:
          ops.push(mk('raw', { detail: `Extension PostgreSQL (${c.name})` }));
      }
    } catch {
      // Opération illisible : ignorée.
    }
  }
  return ops;
}

// ───────────── Alembic ─────────────

/** Type SQLAlchemy lisible : `sa.String(length=50)` → `String(50)`, `sa.Numeric(10, 2)` → `Numeric(10,2)`. */
function saType(raw: string | undefined): string | undefined {
  const t = ctor(raw);
  if (!t) return undefined;
  const { pos, kw } = t.args;
  const args = [kw.length ?? kw.precision ?? pos[0], kw.scale ?? pos[1]].filter((x) => x !== undefined && /^\d+$/.test(x.trim())).map((x) => x!.trim());
  if (t.type === 'DateTime' && isTrue(kw.timezone)) return 'timestamptz';
  return args.length ? `${t.type}(${args.join(',')})` : t.type;
}

function serverDefault(raw: string | undefined): string | undefined {
  if (isNullish(raw)) return undefined;
  const text = ctor(raw);
  if (text && /^(text|literal_column)$/.test(text.type)) return literal(text.args.pos[0], 'py') ?? text.args.pos[0];
  const lit = literal(raw, 'py');
  return lit !== undefined ? `'${lit}'` : raw!.trim();
}

interface SaColumn {
  column: ColumnDef;
  fks: FkDef[];
  indexes: IndexDef[];
}

/** `sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False)`. */
function saColumn(raw: string, line: number): SaColumn | undefined {
  const c = ctor(raw);
  if (!c || c.type !== 'Column') return undefined;
  const { pos, kw } = c.args;
  const name = str(pos[0]);
  if (!name) return undefined;
  const fks: FkDef[] = [];
  let type = saType(kw.type_);
  for (const p of pos.slice(1)) {
    const inner = ctor(p);
    if (inner?.type === 'ForeignKey') {
      const target = str(inner.args.pos[0]) ?? '';
      const dot = target.lastIndexOf('.');
      fks.push({ columns: [name], refTable: dot > 0 ? target.slice(0, dot) : target, refColumns: dot > 0 ? [target.slice(dot + 1)] : [] });
    } else type ??= saType(p);
  }
  const pk = isTrue(kw.primary_key);
  const column: ColumnDef = { name, type, nullable: kw.nullable !== undefined ? isTrue(kw.nullable) : !pk, line };
  if (pk) column.primaryKey = true;
  if (isTrue(kw.autoincrement) || (pk && /Integer/.test(type ?? '') && kw.autoincrement?.trim() !== 'False')) column.auto = true;
  const def = serverDefault(kw.server_default);
  if (def !== undefined) column.default = def;
  const indexes: IndexDef[] = [];
  if (isTrue(kw.unique)) indexes.push({ columns: [name], unique: true });
  else if (isTrue(kw.index)) indexes.push({ columns: [name], unique: false });
  return { column, fks, indexes };
}

const ALEMBIC_OPS =
  /\b(\w+\.(?:create_table|drop_table|rename_table|add_column|drop_column|alter_column|create_index|drop_index|create_foreign_key|create_unique_constraint|create_primary_key|drop_constraint|execute|bulk_insert|batch_alter_table))/;

/** Identifiants de révision Alembic (pour ordonner la chaîne). */
export function alembicRevision(source: string): { revision?: string; down?: string[] } {
  const rev = /^revision(?:\s*:\s*\w+)?\s*=\s*['"]([^'"]+)['"]/m.exec(source)?.[1];
  const downRaw = /^down_revision(?:\s*:[^=]+)?\s*=\s*(.+)$/m.exec(source)?.[1];
  return { revision: rev, down: downRaw ? list(downRaw.trim(), 'py').filter((x) => x !== 'None') : [] };
}

const unwrapName = (raw: string | undefined) => {
  const f = ctor(raw);
  return f && f.type === 'f' ? str(f.args.pos[0]) : str(raw);
};

export function parseAlembic(source: string): SchemaOp[] {
  const text = upSection(stripComments(source, 'py'), /^def\s+upgrade\b/m, /^def\s+downgrade\b/m);
  const lineOf = lineIndex(text);
  const ops: SchemaOp[] = [];
  let batchTable: string | undefined;
  for (const c of findCalls(text, ALEMBIC_OPS, 'py', lineOf)) {
    const [recv, method] = c.name.split('.');
    const { pos: allPos, kw } = parseArgs(c.args, 'py');
    const statement = clip(text.slice(c.index, c.end));
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line: c.line, statement, ...extra });
    if (method === 'batch_alter_table') {
      batchTable = str(allPos[0] ?? kw.table_name);
      continue;
    }
    const batch = recv !== 'op';
    // Les opérations batch_op.* n'ont pas d'argument table : on l'insère.
    const pos = batch && !['create_index', 'drop_index', 'create_foreign_key', 'create_unique_constraint', 'drop_constraint'].includes(method) ? [`'${batchTable ?? ''}'`, ...allPos] : allPos;
    try {
      switch (method) {
        case 'create_table': {
          const table = str(pos[0]);
          if (!table) break;
          const columns: ColumnDef[] = [];
          const fks: FkDef[] = [];
          const indexes: IndexDef[] = [];
          let pk: string[] | undefined;
          for (const p of pos.slice(1)) {
            const col = saColumn(p, c.line);
            if (col) {
              columns.push(col.column);
              fks.push(...col.fks);
              indexes.push(...col.indexes);
              continue;
            }
            const cons = ctor(p);
            if (cons?.type === 'PrimaryKeyConstraint') pk = cons.args.pos.map((x) => str(x)!).filter(Boolean);
            else if (cons?.type === 'UniqueConstraint') indexes.push({ name: str(cons.args.kw.name), columns: cons.args.pos.map((x) => str(x)!).filter(Boolean), unique: true });
            else if (cons?.type === 'ForeignKeyConstraint') {
              const refs = list(cons.args.pos[1], 'py');
              const refTable = refs[0]?.includes('.') ? refs[0].slice(0, refs[0].lastIndexOf('.')) : (refs[0] ?? '');
              fks.push({ name: str(cons.args.kw.name), columns: list(cons.args.pos[0], 'py'), refTable, refColumns: refs.map((r) => r.slice(r.lastIndexOf('.') + 1)) });
            }
          }
          if (!pk) pk = columns.filter((x) => x.primaryKey).map((x) => x.name);
          ops.push(mk('create_table', { table, def: { columns, fks, indexes, pk } }));
          break;
        }
        case 'drop_table': {
          const table = str(pos[0]);
          if (table) ops.push(mk('drop_table', { table, destructive: true }));
          break;
        }
        case 'rename_table': {
          const table = str(pos[0]);
          const newName = str(pos[1]);
          if (table && newName) ops.push(mk('rename_table', { table, def: { newName } }));
          break;
        }
        case 'add_column': {
          const table = str(pos[0]);
          const col = pos[1] ? saColumn(pos[1], c.line) : undefined;
          if (table && col) ops.push(mk('add_column', { table, column: col.column.name, def: { column: col.column, fks: col.fks, indexes: col.indexes } }));
          break;
        }
        case 'drop_column': {
          const table = str(pos[0]);
          const column = str(pos[1]);
          if (table && column) ops.push(mk('drop_column', { table, column, destructive: true }));
          break;
        }
        case 'alter_column': {
          const table = str(pos[0]);
          const column = str(pos[1]);
          if (!table || !column) break;
          const alter: { type?: string; nullable?: boolean; default?: string | null } = {};
          if (kw.type_) alter.type = saType(kw.type_);
          if (kw.nullable !== undefined) alter.nullable = isTrue(kw.nullable);
          if (kw.server_default !== undefined) alter.default = serverDefault(kw.server_default) ?? null;
          if (Object.keys(alter).length) ops.push(mk('alter_column', { table, column, def: { alter } }));
          const newName = str(kw.new_column_name);
          if (newName) ops.push(mk('rename_column', { table, column, def: { newName } }));
          break;
        }
        case 'create_index': {
          const name = unwrapName(pos[0]);
          const table = batch ? batchTable : str(pos[1] ?? kw.table_name);
          const columns = list(batch ? pos[1] : (pos[2] ?? kw.columns), 'py');
          if (table) ops.push(mk('create_index', { table, index: name, def: { indexes: [{ name, columns, unique: isTrue(kw.unique) }], concurrent: isTrue(kw.postgresql_concurrently) } }));
          break;
        }
        case 'drop_index': {
          const name = unwrapName(pos[0]);
          const table = batch ? batchTable : str(kw.table_name ?? pos[1]);
          if (name) ops.push(mk('drop_index', { table, index: name }));
          break;
        }
        case 'create_foreign_key': {
          const [name, src, ref, cols, refCols] = batch ? [pos[0], `'${batchTable}'`, pos[1], pos[2], pos[3]] : pos;
          const table = str(src);
          const refTable = str(ref);
          if (table && refTable) ops.push(mk('add_constraint', { table, def: { fks: [{ name: unwrapName(name), columns: list(cols, 'py'), refTable, refColumns: list(refCols, 'py') }], constraint: unwrapName(name) } }));
          break;
        }
        case 'create_unique_constraint': {
          const table = batch ? batchTable : str(pos[1]);
          const name = unwrapName(pos[0]);
          if (table) ops.push(mk('add_constraint', { table, def: { indexes: [{ name, columns: list(batch ? pos[1] : pos[2], 'py'), unique: true }], constraint: name } }));
          break;
        }
        case 'create_primary_key': {
          const table = str(pos[1]);
          if (table) ops.push(mk('add_constraint', { table, def: { pk: list(pos[2], 'py'), constraint: unwrapName(pos[0]) } }));
          break;
        }
        case 'drop_constraint': {
          const name = unwrapName(pos[0]);
          const table = batch ? batchTable : str(pos[1] ?? kw.table_name);
          if (table && name) ops.push(mk('drop_constraint', { table, def: { constraint: name } }));
          break;
        }
        case 'execute': {
          const arg = ctor(pos[0]);
          const sql = arg && arg.type === 'text' ? literal(arg.args.pos[0], 'py') : literal(pos[0], 'py');
          if (sql) ops.push(...parseSql(sql, { line: c.line }));
          break;
        }
        case 'bulk_insert':
          ops.push(mk('data', { detail: tr('bulk_insert : insertion de données', 'bulk_insert: data insertion') }));
          break;
      }
    } catch {
      // Appel illisible : ignoré.
    }
  }
  return ops;
}
