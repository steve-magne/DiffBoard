import { isNullish, isTrue, list, literal, parseArgs, scalar, stripComments, upSection, type Args } from './lex.js';
import { makeOp, pluralize, singular, type ColumnDef, type FkDef, type IndexDef, type SchemaOp } from './model.js';
import { parseSql } from './sql.js';

// Migrations ActiveRecord (db/migrate/*.rb) et db/schema.rb : mêmes appels (create_table, t.string…).
// ponytail: découpage ligne à ligne avec continuation (parenthèses ouvertes, virgule finale) ; les blocs
// `reversible`, `up_only` et les conditions Ruby ne sont pas interprétés finement.

interface RbStatement {
  text: string;
  line: number;
  /** Corps d'un heredoc ouvert sur la ligne (`execute <<~SQL`). */
  heredoc?: string;
}

/** Instructions logiques d'un fichier Ruby (heredocs extraits, commentaires retirés). */
export function rubyStatements(source: string): RbStatement[] {
  const lines = source.split('\n');
  const heredocs = new Map<number, string>();
  for (let i = 0; i < lines.length; i++) {
    const m = /<<([~-]?)(['"]?)([A-Z_][A-Z0-9_]*)\2/.exec(lines[i]);
    if (!m) continue;
    const body: string[] = [];
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== m[3]) body.push(lines[j++]);
    heredocs.set(i, body.join('\n'));
    for (let k = i + 1; k <= j && k < lines.length; k++) lines[k] = '';
    lines[i] = lines[i].replace(m[0], '""');
  }
  const code = stripComments(lines.join('\n'), 'rb').split('\n');
  const out: RbStatement[] = [];
  let buf = '';
  let start = 0;
  let depth = 0;
  let heredoc: string | undefined;
  code.forEach((raw, i) => {
    const text = raw.trim();
    if (!buf) start = i;
    if (heredocs.has(i)) heredoc = heredocs.get(i);
    buf += (buf ? ' ' : '') + text;
    for (const c of text.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""')) {
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
    }
    if (depth > 0 || /[,\\]$|(?:&&|\|\||[+=])$/.test(text)) return;
    depth = 0;
    if (buf.trim()) out.push({ text: buf.trim(), line: start + 1, heredoc });
    buf = '';
    heredoc = undefined;
  });
  if (buf.trim()) out.push({ text: buf.trim(), line: start + 1, heredoc });
  return out;
}

const BLOCK = /\s+do(?:\s*\|[^|]*\|)?$/;
const OPENER = /^(if|unless|case|while|until|begin|def|class|module)\b/;

/** `nom args`, `nom(args)`, `recv.nom args` → { recv, name, args }. */
function call(text: string): { recv?: string; name: string; args: Args; raw: string } | undefined {
  const s = text.replace(BLOCK, '');
  const m = /^(?:(\w+)\.)?(\w+[!?]?)(?:\s*\(([\s\S]*)\)|\s+([\s\S]*))?$/.exec(s);
  if (!m) return undefined;
  const raw = (m[3] ?? m[4] ?? '').trim();
  return { recv: m[1], name: m[2], args: parseArgs(raw, 'rb'), raw };
}

const sym = (raw: string | undefined) => scalar(raw, 'rb');

/** Valeur par défaut lisible : `"x"` → 'x', `-> { "now()" }` → now(). */
function defaultOf(raw: string | undefined): string | undefined {
  if (isNullish(raw)) return undefined;
  const lambda = /^->\s*\{\s*([\s\S]*?)\s*\}$/.exec(raw!.trim());
  if (lambda) return literal(lambda[1], 'rb') ?? lambda[1];
  const lit = literal(raw, 'rb');
  return lit !== undefined && /^["']/.test(raw!.trim()) ? `'${lit}'` : (lit ?? raw!.trim());
}

/** Type SQL lisible d'une colonne Rails : string(50), decimal(10,2), integer[]… */
function typeOf(type: string, kw: Record<string, string>): string {
  let t = type === 'references' || type === 'belongs_to' ? 'bigint' : type;
  const limit = sym(kw.limit);
  const precision = sym(kw.precision);
  const scale = sym(kw.scale);
  if (precision && t === 'decimal') t += `(${precision}${scale ? `,${scale}` : ''})`;
  else if (limit && /^(string|integer|binary|text)$/.test(t)) t += `(${limit})`;
  if (isTrue(kw.array)) t += '[]';
  return t;
}

function column(name: string, type: string, kw: Record<string, string>, line: number): ColumnDef {
  const c: ColumnDef = { name, type: typeOf(type, kw), nullable: !/^false$/.test(kw.null?.trim() ?? ''), line };
  const d = defaultOf(kw.default);
  if (d !== undefined) c.default = d;
  if (isTrue(kw.primary_key)) (c.primaryKey = true), (c.nullable = false);
  if (/^(primary_key|serial|bigserial)$/.test(type)) c.auto = true;
  return c;
}

const COLUMN_TYPES = new Set([
  'string', 'text', 'integer', 'bigint', 'float', 'decimal', 'numeric', 'datetime', 'timestamp', 'timestamptz', 'time', 'date', 'binary',
  'boolean', 'json', 'jsonb', 'uuid', 'citext', 'inet', 'cidr', 'macaddr', 'hstore', 'money', 'interval', 'xml', 'tsvector', 'enum',
  'virtual', 'primary_key', 'serial', 'bigserial', 'smallint', 'blob', 'point', 'ltree', 'int4range', 'daterange', 'tsrange',
]);

interface Ref {
  columns: ColumnDef[];
  fks: FkDef[];
  indexes: IndexDef[];
}

/** `references :user, foreign_key: true, polymorphic: true…` → colonnes user_id (+ user_type), FK, index. */
function reference(table: string, ref: string, kw: Record<string, string>, line: number): Ref {
  const col = column(`${ref}_id`, sym(kw.type) ?? 'bigint', kw, line);
  const columns = [col];
  const fks: FkDef[] = [];
  const indexes: IndexDef[] = [];
  if (isTrue(kw.polymorphic)) columns.push(column(`${ref}_type`, 'string', kw, line));
  const fk = kw.foreign_key?.trim();
  if (fk && !/^(false|nil)$/.test(fk)) {
    const to = /to_table:\s*:?["']?(\w+)/.exec(fk)?.[1];
    fks.push({ columns: [col.name], refTable: to ?? pluralize(ref), refColumns: [] });
  }
  if (!/^false$/.test(kw.index?.trim() ?? '')) {
    const cols = columns.map((c) => c.name).reverse();
    indexes.push({ name: `index_${table}_on_${(isTrue(kw.polymorphic) ? cols : [col.name]).join('_and_')}`, columns: isTrue(kw.polymorphic) ? cols : [col.name], unique: /unique:\s*true/.test(kw.index ?? '') });
  }
  return { columns, fks, indexes };
}

function indexDef(table: string, colsRaw: string | undefined, kw: Record<string, string>): IndexDef {
  const columns = list(colsRaw, 'rb');
  return { name: sym(kw.name) ?? `index_${table}_on_${columns.join('_and_')}`, columns, unique: isTrue(kw.unique) };
}

const timestamps = (kw: Record<string, string>, line: number): ColumnDef[] =>
  ['created_at', 'updated_at'].map((n) => column(n, 'datetime', { null: 'false', ...kw }, line));

interface Block {
  kind: 'create' | 'change' | 'down' | 'other';
  table?: string;
  recv?: string;
  op?: SchemaOp;
}

/** Opérations d'une migration ActiveRecord (ou de db/schema.rb). */
export function parseRails(source: string): SchemaOp[] {
  const text = upSection(source, /^\s*def\s+(self\.)?up\b/m, /^\s*def\s+(self\.)?down\b/m);
  const ops: SchemaOp[] = [];
  const stack: Block[] = [];
  const inDown = () => stack.some((b) => b.kind === 'down');

  for (const st of rubyStatements(text)) {
    const s = st.text;
    const mk = (kind: SchemaOp['kind'], extra: Partial<SchemaOp> = {}) => makeOp(kind, '', { line: st.line, statement: s.length > 300 ? `${s.slice(0, 299)}…` : s, ...extra });

    if (/^end\b/.test(s)) {
      const b = stack.pop();
      if (b?.op && !inDown()) ops.push(b.op);
      continue;
    }
    const opensBlock = BLOCK.test(s) || (OPENER.test(s) && !/\bend$/.test(s));
    if (inDown()) {
      if (opensBlock) stack.push({ kind: 'other' });
      continue;
    }
    const c = call(s);
    const top = stack[stack.length - 1];

    // ── Instructions dans un bloc create_table / change_table ──
    if (c && top && (top.kind === 'create' || top.kind === 'change') && c.recv === top.recv) {
      const table = top.table!;
      const { pos, kw } = c.args;
      const def = top.op?.def;
      const addCols = (cols: ColumnDef[], ref?: Ref) => {
        if (def) {
          def.columns!.push(...cols);
          def.fks!.push(...(ref?.fks ?? []));
          def.indexes!.push(...(ref?.indexes ?? []));
        } else for (const col of cols) ops.push(mk('add_column', { table, column: col.name, def: { column: col, fks: ref?.fks.filter((f) => f.columns.includes(col.name)), indexes: ref?.indexes.filter((i) => i.columns[0] === col.name || i.columns.includes(col.name)) } }));
      };
      if (c.name === 'column' && pos.length >= 2) addCols([column(sym(pos[0])!, sym(pos[1])!, kw, st.line)]);
      else if (COLUMN_TYPES.has(c.name)) addCols(pos.map((p) => column(sym(p)!, c.name, kw, st.line)));
      else if (c.name === 'references' || c.name === 'belongs_to') for (const p of pos) {
        const ref = reference(table, sym(p)!, kw, st.line);
        addCols(ref.columns, ref);
      }
      else if (c.name === 'timestamps') addCols(timestamps(kw, st.line));
      else if (c.name === 'index') {
        const idx = indexDef(table, pos[0], kw);
        if (def) def.indexes!.push(idx);
        else ops.push(mk('create_index', { table, index: idx.name, def: { indexes: [idx], concurrent: /concurrently/.test(kw.algorithm ?? '') } }));
      } else if (!def) {
        if (c.name === 'remove') for (const p of pos) ops.push(mk('drop_column', { table, column: sym(p), destructive: true }));
        else if (c.name === 'rename' && pos.length >= 2) ops.push(mk('rename_column', { table, column: sym(pos[0]), def: { newName: sym(pos[1]) } }));
        else if (c.name === 'change' && pos.length >= 2) ops.push(mk('alter_column', { table, column: sym(pos[0]), def: { alter: alterOf(sym(pos[1]), kw) } }));
        else if (c.name === 'change_default') ops.push(mk('alter_column', { table, column: sym(pos[0]), def: { alter: { default: defaultOf(kw.to ?? pos[1]) ?? null } } }));
        else if (c.name === 'change_null') ops.push(mk('alter_column', { table, column: sym(pos[0]), def: { alter: { nullable: !/^false$/.test(pos[1]?.trim() ?? '') } } }));
        else if (c.name === 'remove_references' || c.name === 'remove_belongs_to') for (const p of pos) ops.push(mk('drop_column', { table, column: `${sym(p)}_id`, destructive: true }));
        else if (c.name === 'remove_timestamps') for (const n of ['created_at', 'updated_at']) ops.push(mk('drop_column', { table, column: n, destructive: true }));
        else if (c.name === 'remove_index') ops.push(mk('drop_index', { table, index: sym(kw.name), def: { columnsRef: list(kw.column ?? pos[0], 'rb') } }));
      }
      if (opensBlock) stack.push({ kind: 'other' });
      continue;
    }

    if (c && opensBlock && (c.name === 'create_table' || c.name === 'change_table')) {
      const table = sym(c.args.pos[0]);
      const recv = /\|\s*(\w+)\s*\|$/.exec(s)?.[1];
      if (!table) {
        stack.push({ kind: 'other' });
        continue;
      }
      if (c.name === 'change_table') {
        stack.push({ kind: 'change', table, recv });
        continue;
      }
      const { kw } = c.args;
      const columns: ColumnDef[] = [];
      const pkName = sym(kw.primary_key) ?? 'id';
      const id = kw.id?.trim();
      if (id !== 'false') {
        const type = id && id !== 'true' ? sym(id)! : 'bigint';
        columns.push({ name: pkName, type: type === 'primary_key' ? 'bigint' : type, nullable: false, primaryKey: true, auto: !/uuid|string/.test(type), line: st.line });
      }
      const op = mk('create_table', { table, def: { columns, fks: [], indexes: [], ifNotExists: /if_not_exists:\s*true/.test(c.raw) } });
      stack.push({ kind: 'create', table, recv, op });
      continue;
    }

    const data = dataOp(st, mk);
    if (opensBlock) {
      // `dir.down do` / `down do` : retour arrière, ignoré.
      stack.push({ kind: /^(\w+\.)?down\b/.test(s) ? 'down' : 'other' });
    }
    if (data) ops.push(data);
    else if (c && (!opensBlock || c.name === 'execute')) ops.push(...topLevel(c, st, mk));
  }
  return ops;
}

/** Code Ruby de données : `Model.where(…).update_all`, `delete_all`, `find_each`… */
function dataOp(st: RbStatement, mk: (k: SchemaOp['kind'], e?: Partial<SchemaOp>) => SchemaOp): SchemaOp | undefined {
  const m = /^([A-Z]\w*)(?:::\w+)*\.[\s\S]*?\b(update_all|delete_all|destroy_all|find_each|in_batches|insert_all|upsert_all|update_columns?|each)\b/.exec(st.text);
  if (!m || m[1] === 'ActiveRecord') return undefined;
  const unbounded = /^(delete_all|destroy_all|update_all)$/.test(m[2]) && !/\.(where|find_by|joins|limit)\b/.test(st.text);
  const table = pluralize(m[1].replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase());
  return mk('data', { table, destructive: unbounded, def: unbounded ? { unbounded: m[2] === 'update_all' ? 'update' : 'delete' } : {} });
}

function alterOf(type: string | undefined, kw: Record<string, string>) {
  const alter: { type?: string; nullable?: boolean; default?: string | null } = {};
  if (type) alter.type = typeOf(type, kw);
  if (kw.null !== undefined) alter.nullable = !/^false$/.test(kw.null.trim());
  if (kw.default !== undefined) alter.default = defaultOf(kw.default) ?? null;
  return alter;
}

function topLevel(c: NonNullable<ReturnType<typeof call>>, st: RbStatement, mk: (k: SchemaOp['kind'], e?: Partial<SchemaOp>) => SchemaOp): SchemaOp[] {
  const { pos, kw } = c.args;
  const table = sym(pos[0]);
  if (c.recv) return [];
  switch (c.name) {
    case 'add_column':
      if (!table || pos.length < 3) return [];
      return [mk('add_column', { table, column: sym(pos[1]), def: { column: column(sym(pos[1])!, sym(pos[2])!, kw, st.line), ifNotExists: isTrue(kw.if_not_exists) } })];
    case 'remove_column':
      return table && pos[1] ? [mk('drop_column', { table, column: sym(pos[1]), destructive: true })] : [];
    case 'remove_columns':
      return table ? pos.slice(1).map((p) => mk('drop_column', { table, column: sym(p), destructive: true })) : [];
    case 'rename_column':
      return table && pos.length >= 3 ? [mk('rename_column', { table, column: sym(pos[1]), def: { newName: sym(pos[2]) } })] : [];
    case 'change_column':
      return table && pos.length >= 3 ? [mk('alter_column', { table, column: sym(pos[1]), def: { alter: alterOf(sym(pos[2]), kw) } })] : [];
    case 'change_column_null':
      return table && pos.length >= 3 ? [mk('alter_column', { table, column: sym(pos[1]), def: { alter: { nullable: !/^false$/.test(pos[2].trim()) } } })] : [];
    case 'change_column_default': {
      const to = kw.to ?? pos[2];
      if (!table || !pos[1] || to === undefined) return [];
      return [mk('alter_column', { table, column: sym(pos[1]), def: { alter: { default: defaultOf(to) ?? null } } })];
    }
    case 'add_index': {
      if (!table) return [];
      const idx = indexDef(table, pos[1], kw);
      return [mk('create_index', { table, index: idx.name, def: { indexes: [idx], concurrent: /concurrently/.test(kw.algorithm ?? '') } })];
    }
    case 'remove_index':
      return table ? [mk('drop_index', { table, index: sym(kw.name), def: { columnsRef: list(kw.column ?? pos[1], 'rb') } })] : [];
    case 'add_reference':
    case 'add_belongs_to': {
      if (!table || !pos[1]) return [];
      const ref = reference(table, sym(pos[1])!, kw, st.line);
      return ref.columns.map((col, i) =>
        mk('add_column', { table, column: col.name, def: { column: col, fks: i === 0 ? ref.fks : [], indexes: i === 0 ? ref.indexes : [] } }),
      );
    }
    case 'remove_reference':
    case 'remove_belongs_to':
      return table && pos[1] ? [mk('drop_column', { table, column: `${sym(pos[1])}_id`, destructive: true })] : [];
    case 'add_timestamps':
      return table ? timestamps(kw, st.line).map((col) => mk('add_column', { table, column: col.name, def: { column: col } })) : [];
    case 'remove_timestamps':
      return table ? ['created_at', 'updated_at'].map((n) => mk('drop_column', { table, column: n, destructive: true })) : [];
    case 'add_foreign_key': {
      const to = sym(pos[1]);
      if (!table || !to) return [];
      const fk: FkDef = { name: sym(kw.name), columns: [sym(kw.column) ?? `${singular(to)}_id`], refTable: to, refColumns: [sym(kw.primary_key) ?? 'id'] };
      return [mk('add_constraint', { table, def: { fks: [fk], constraint: fk.name, notValid: /validate:\s*false/.test(c.raw) } })];
    }
    case 'remove_foreign_key': {
      if (!table) return [];
      const name = sym(kw.name);
      const to = pos[1] ? sym(pos[1]) : sym(kw.to_table);
      const col = sym(kw.column);
      return [mk('drop_constraint', { table, def: name ? { constraint: name } : { fkRef: { refTable: to, columns: col ? [col] : undefined } } })];
    }
    case 'drop_table':
      return table ? [mk('drop_table', { table, destructive: true })] : [];
    case 'rename_table':
      return table && pos[1] ? [mk('rename_table', { table, def: { newName: sym(pos[1]) } })] : [];
    case 'execute': {
      const sql = st.heredoc ?? literal(pos[0], 'rb');
      return sql ? parseSql(sql, { line: st.heredoc !== undefined ? st.line + 1 : st.line }) : [];
    }
  }
  return [];
}
