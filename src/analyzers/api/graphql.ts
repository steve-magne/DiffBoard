import type { ApiSpecChange } from '../../types/index.js';
import { tr } from '../../i18n.js';

// Diff de schémas GraphQL (SDL) par analyse lexicale. ponytail: pas de parseur GraphQL complet —
// valeurs par défaut objets, directives sur les types et schémas répartis sur plusieurs fichiers
// (`extend type` dans un autre fichier) ne sont pas suivis ; passer à `graphql-js` si besoin.

type Kind = 'type' | 'input' | 'interface' | 'enum' | 'union' | 'scalar';

interface GqlArg {
  type: string;
  hasDefault: boolean;
}

interface GqlField {
  type: string;
  hasDefault: boolean;
  args: Map<string, GqlArg>;
}

interface GqlType {
  kind: Kind;
  fields: Map<string, GqlField>;
  /** Valeurs d'enum ou membres d'union. */
  values: Set<string>;
}

const TYPE_REF = String.raw`(\[[\s\w!\[\]]*\]\s*!?|\w+\s*!?)`;
const FIELD_RE = new RegExp(String.raw`(\w+)\s*(?:\(([^)]*)\))?\s*:\s*${TYPE_REF}(\s*=)?`, 'g');
const ARG_RE = new RegExp(String.raw`(\w+)\s*:\s*${TYPE_REF}(\s*=)?`, 'g');
const clean = (t: string) => t.replace(/\s+/g, '');

export function parseGraphql(text: string): Map<string, GqlType> {
  const src = text
    .replace(/"""[\s\S]*?"""/g, ' ')
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/#[^\n]*/g, ' ')
    .replace(/@\w+(\s*\([^)]*\))?/g, ' ');
  const types = new Map<string, GqlType>();
  const get = (name: string, kind: Kind) => {
    let t = types.get(name);
    if (!t) types.set(name, (t = { kind, fields: new Map(), values: new Set() }));
    return t;
  };

  for (const m of src.matchAll(/\b(?:extend\s+)?(type|input|interface|enum)\s+(\w+)[^{}]*\{([^}]*)\}/g)) {
    const t = get(m[2], m[1] as Kind);
    if (m[1] === 'enum') {
      for (const v of m[3].split(/[\s,]+/)) if (/^[A-Za-z_]\w*$/.test(v)) t.values.add(v);
      continue;
    }
    for (const f of m[3].matchAll(FIELD_RE)) {
      const args = new Map<string, GqlArg>();
      for (const a of (f[2] ?? '').matchAll(ARG_RE)) args.set(a[1], { type: clean(a[2]), hasDefault: !!a[3] });
      t.fields.set(f[1], { type: clean(f[3]), hasDefault: !!f[4], args });
    }
  }
  for (const m of src.matchAll(/\b(?:extend\s+)?union\s+(\w+)\s*=\s*\|?\s*(\w+(?:\s*\|\s*\w+)*)/g)) {
    const t = get(m[1], 'union');
    for (const v of m[2].split('|')) t.values.add(v.trim());
  }
  for (const m of src.matchAll(/\b(?:extend\s+)?scalar\s+(\w+)/g)) get(m[1], 'scalar');
  return types;
}

const nonNull = (t: string) => t.endsWith('!');

/** Changement de type compatible : non-null ajouté en sortie, retiré en entrée. */
function safeTypeChange(from: string, to: string, input: boolean): boolean {
  return input ? from === `${to}!` : to === `${from}!`;
}

export function diffGraphql(before: string | undefined, after: string | undefined): ApiSpecChange[] {
  const a = parseGraphql(before ?? '');
  const b = parseGraphql(after ?? '');
  const changes: ApiSpecChange[] = [];
  const push = (kind: ApiSpecChange['kind'], target: string, detail: string, breaking: boolean) => changes.push({ kind, target, detail, breaking });

  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const ta = a.get(name);
    const tb = b.get(name);
    if (!tb) {
      push('removed', `${ta!.kind} ${name}`, tr('Type retiré', 'Type removed'), true);
      continue;
    }
    if (!ta) {
      push('added', `${tb.kind} ${name}`, tr('Nouveau type', 'New type'), false);
      continue;
    }
    if (ta.kind !== tb.kind) {
      push('modified', name, tr(`Nature changée : ${ta.kind} → ${tb.kind}`, `Kind changed: ${ta.kind} → ${tb.kind}`), true);
      continue;
    }
    const input = tb.kind === 'input';

    for (const v of [...ta.values].filter((x) => !tb.values.has(x)).sort()) {
      push('removed', `${name}.${v}`, tb.kind === 'union' ? tr("Membre d'union retiré", 'Union member removed') : tr("Valeur d'énumération retirée", 'Enum value removed'), true);
    }
    for (const v of [...tb.values].filter((x) => !ta.values.has(x)).sort()) {
      push('added', `${name}.${v}`, tb.kind === 'union' ? tr("Nouveau membre d'union", 'New union member') : tr("Nouvelle valeur d'énumération", 'New enum value'), false);
    }

    for (const fname of [...new Set([...ta.fields.keys(), ...tb.fields.keys()])].sort()) {
      const fa = ta.fields.get(fname);
      const fb = tb.fields.get(fname);
      const target = `${name}.${fname}`;
      if (!fb) {
        push('removed', target, input ? tr("Champ d'entrée retiré", 'Input field removed') : tr('Champ retiré', 'Field removed'), true);
        continue;
      }
      if (!fa) {
        const required = input && nonNull(fb.type) && !fb.hasDefault;
        push('added', target, required ? tr(`Nouveau champ obligatoire (${fb.type})`, `New required field (${fb.type})`) : tr(`Nouveau champ (${fb.type})`, `New field (${fb.type})`), required);
        continue;
      }
      if (fa.type !== fb.type) push('modified', target, `Type ${fa.type} → ${fb.type}`, !safeTypeChange(fa.type, fb.type, input));
      for (const arg of [...new Set([...fa.args.keys(), ...fb.args.keys()])].sort()) {
        const aa = fa.args.get(arg);
        const ab = fb.args.get(arg);
        const at = `${target}(${arg})`;
        if (!ab) push('removed', at, tr('Argument retiré', 'Argument removed'), true);
        else if (!aa) {
          const required = nonNull(ab.type) && !ab.hasDefault;
          push('added', at, required ? tr(`Nouvel argument obligatoire (${ab.type})`, `New required argument (${ab.type})`) : tr(`Nouvel argument (${ab.type})`, `New argument (${ab.type})`), required);
        } else if (aa.type !== ab.type) push('modified', at, `Type ${aa.type} → ${ab.type}`, !safeTypeChange(aa.type, ab.type, true));
      }
    }
  }
  return changes;
}
