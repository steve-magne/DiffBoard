import { lineIndex, list, literal, matching, splitTop, stripComments, topIndex } from './lex.js';
import { tableKey, type ColumnDef, type FkDef, type IndexDef, type Schema, type TableDef } from './model.js';

// Schéma Prisma (schema.prisma, ou dossier multi-fichiers prisma/schema/*.prisma) → schéma en mémoire.
// ponytail: lecture ligne à ligne des blocs `model` ; les types composites (MongoDB) et les vues sont ignorés.

const SCALARS = new Set(['String', 'Int', 'BigInt', 'Float', 'Decimal', 'Boolean', 'DateTime', 'Json', 'Bytes']);
/** Valeurs par défaut calculées par le client Prisma, pas par la base. */
export const CLIENT_DEFAULT = /^(cuid|uuid|nanoid|ulid)\s*\(/;

interface Field {
  name: string;
  type: string;
  optional: boolean;
  list: boolean;
  attrs: string;
  line: number;
}

interface Model {
  name: string;
  file: string;
  line: number;
  fields: Field[];
  blockAttrs: string[];
}

/** Argument d'un attribut : `@default(now())` → `now()` ; `@id` → '' ; absent → undefined. */
function attr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`@${name.replace('.', '\\.')}(?![\\w.])`, 'g');
  const m = re.exec(attrs);
  if (!m) return undefined;
  let i = m.index + m[0].length;
  while (attrs[i] === ' ') i++;
  if (attrs[i] !== '(') return '';
  return attrs.slice(i + 1, matching(attrs, i, 'js')).trim();
}

/** Argument nommé d'un attribut : `fields: [a, b]` dans `@relation(fields: [a, b], references: [id])`. */
function namedArg(args: string, name: string): string | undefined {
  for (const part of splitTop(args, 'js')) {
    const colon = topIndex(part, ':', 'js');
    if (colon > 0 && part.slice(0, colon).trim() === name) return part.slice(colon + 1).trim();
  }
  return undefined;
}

/** Premier argument positionnel : `[a, b]` dans `@@index([a, b], map: "x")`. */
function firstPositional(args: string): string | undefined {
  const first = splitTop(args, 'js')[0];
  return first && topIndex(first, ':', 'js') < 0 ? first : undefined;
}

/** Noms de champs d'une liste Prisma : `[a, b(sort: Desc)]` → ['a', 'b']. */
const fieldList = (raw: string | undefined) => list(raw, 'js').map((x) => x.replace(/\(.*$/, '').trim()).filter(Boolean);

function parseFile(file: string, text: string, models: Model[]): string | undefined {
  const src = stripComments(text, 'js');
  const lineOf = lineIndex(src);
  let provider: string | undefined;
  const re = /^[ \t]*(model|datasource|enum|view|type|generator)\s+(\w+)\s*\{/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const open = m.index + m[0].length - 1;
    const close = matching(src, open, 'js');
    const body = src.slice(open + 1, close);
    const bodyLine = lineOf(open + 1);
    re.lastIndex = close;
    if (m[1] === 'datasource') {
      provider = literal(/provider\s*=\s*("[^"]*")/.exec(body)?.[1], 'js') ?? provider;
      continue;
    }
    if (m[1] !== 'model') continue;
    const model: Model = { name: m[2], file, line: lineOf(m.index), fields: [], blockAttrs: [] };
    body.split('\n').forEach((raw, k) => {
      const lineText = raw.trim();
      if (!lineText) return;
      if (lineText.startsWith('@@')) {
        model.blockAttrs.push(lineText);
        return;
      }
      const f = /^(\w+)\s+(\w+(?:\.\w+)?(?:\([^)]*\))?)(\[\])?(\?)?\s*(.*)$/.exec(lineText);
      if (f) model.fields.push({ name: f[1], type: f[2], list: !!f[3], optional: !!f[4], attrs: f[5], line: bodyLine + k });
    });
    models.push(model);
  }
  return provider;
}

export interface PrismaSchema {
  schema: Schema;
  provider?: string;
}

/** Lit un ou plusieurs fichiers `.prisma` (même schéma logique). */
export function parsePrisma(files: { file: string; text: string }[]): PrismaSchema {
  const models: Model[] = [];
  let provider: string | undefined;
  for (const f of files) {
    try {
      provider = parseFile(f.file, f.text, models) ?? provider;
    } catch {
      // Fichier illisible : ignoré.
    }
  }
  const byName = new Map(models.map((m) => [m.name, m]));
  const tableOf = (m: Model) => literal(attr(m.blockAttrs.join(' '), '@map') ?? undefined, 'js') ?? m.name;
  const columnOf = (m: Model | undefined, field: string) => {
    const f = m?.fields.find((x) => x.name === field);
    return (f && literal(attr(f.attrs, 'map'), 'js')) ?? field;
  };

  const schema: Schema = new Map();
  for (const m of models) {
    const name = tableOf(m);
    const table: TableDef = { name, model: m.name, columns: [], foreignKeys: [], indexes: [], line: m.line, file: m.file, files: new Set([m.file]) };
    for (const f of m.fields) {
      const target = byName.get(f.type);
      if (target) {
        const rel = attr(f.attrs, 'relation');
        const fields = rel !== undefined ? fieldList(namedArg(rel, 'fields')) : [];
        if (fields.length) {
          const fk: FkDef = {
            name: literal(namedArg(rel!, 'map'), 'js'),
            columns: fields.map((x) => columnOf(m, x)),
            refTable: tableOf(target),
            refColumns: fieldList(namedArg(rel!, 'references')).map((x) => columnOf(target, x)),
          };
          table.foreignKeys.push(fk);
        }
        continue;
      }
      const base = f.type.replace(/\(.*$/, '');
      // Types composites MongoDB (`type Address {}`) : pas de colonne.
      if (!SCALARS.has(base) && base !== 'Unsupported' && !/^[A-Z]/.test(base)) continue;
      const native = /@db\.(\w+)(\([^)]*\))?/.exec(f.attrs);
      const def = attr(f.attrs, 'default');
      const column: ColumnDef = {
        name: literal(attr(f.attrs, 'map'), 'js') ?? f.name,
        type: (native ? `${native[1]}${native[2] ?? ''}` : f.type) + (f.list ? '[]' : ''),
        nullable: f.optional,
        line: f.line,
        file: m.file,
      };
      if (def !== undefined && def !== '') {
        if (/^autoincrement\s*\(/.test(def)) column.auto = true;
        else column.default = def;
      }
      if (attr(f.attrs, 'id') !== undefined) {
        column.primaryKey = true;
        column.nullable = false;
      }
      table.columns.push(column);
      const unique = attr(f.attrs, 'unique');
      if (unique !== undefined) table.indexes.push({ name: literal(namedArg(unique, 'map'), 'js'), columns: [column.name], unique: true });
    }
    for (const a of m.blockAttrs) {
      const kind = /^@@(\w+)/.exec(a)?.[1];
      const args = attr(a.slice(1), kind ?? '') ?? '';
      const cols = () => fieldList(namedArg(args, 'fields') ?? firstPositional(args)).map((x) => columnOf(m, x));
      if (kind === 'id') {
        const pk = cols().map((c) => c.toLowerCase());
        for (const c of table.columns) if (pk.includes(c.name.toLowerCase())) (c.primaryKey = true), (c.nullable = false);
      } else if (kind === 'unique' || kind === 'index') {
        const idx: IndexDef = { name: literal(namedArg(args, 'map') ?? namedArg(args, 'name'), 'js'), columns: cols(), unique: kind === 'unique' };
        if (idx.columns.length) table.indexes.push(idx);
      }
    }
    schema.set(tableKey(name), table);
  }
  return { schema, provider };
}
