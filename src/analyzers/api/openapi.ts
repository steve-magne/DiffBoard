import YAML from 'yaml';
import type { ApiSpecChange } from '../../types/index.js';
import { cmp } from '../util.js';
import { tr } from '../../i18n.js';

// Diff structurel de contrats OpenAPI 3 / Swagger 2. Le sens compte : ce qui est cassant pour une
// requête (champ obligatoire ajouté) ne l'est pas pour une réponse, et inversement.
// ponytail: oneOf/anyOf, `nullable` et `$ref` externes (autres fichiers) ne sont pas comparés.

type Json = any;
type Dir = 'request' | 'response';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

export function looksLikeOpenApi(text: string | undefined): boolean {
  if (!text) return false;
  // Clé de PREMIER niveau suivie d'une version : YAML (`openapi: 3.0.3`) ou JSON, éventuellement minifié
  // (`{"openapi":"3.0.3",…}`). Un service compose `swagger:` ou une option `openapi: { enabled: true }` n'en est pas un.
  return /^["']?(openapi|swagger)["']?\s*:\s*["']?\d/m.test(text) || /"(openapi|swagger)"\s*:\s*"\d/.test(text.slice(0, 4000));
}

const VERSION = (v: unknown) => typeof v === 'string' || typeof v === 'number';

/**
 * Document OpenAPI / Swagger lu, `null` s'il en a l'air mais que le YAML/JSON est invalide,
 * undefined si ce n'est pas un contrat (document lisible sans `openapi` / `swagger` de premier niveau).
 */
export function readOpenApi(file: string, text: string | undefined): Json | null | undefined {
  if (!looksLikeOpenApi(text)) return undefined;
  let doc: Json;
  try {
    doc = file.endsWith('.json') ? JSON.parse(text!) : YAML.parse(text!, { merge: true, maxAliasCount: 10000 });
  } catch {
    return null;
  }
  return doc && typeof doc === 'object' && (VERSION(doc.openapi) || VERSION(doc.swagger)) ? doc : undefined;
}

export function parseOpenApi(file: string, text: string | undefined): Json | undefined {
  return readOpenApi(file, text) ?? undefined;
}

function pointer(doc: Json, ref: string): Json {
  if (!ref.startsWith('#/')) return undefined;
  let node = doc;
  for (const raw of ref.slice(2).split('/')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = node[decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return node;
}

/** Suit les `$ref` locaux (chaînes de références comprises, bornées). */
function deref(doc: Json, node: Json): { node: Json; ref?: string } {
  let ref: string | undefined;
  for (let hops = 0; node && typeof node === 'object' && typeof node.$ref === 'string' && hops < 20; hops++) {
    ref = node.$ref;
    node = pointer(doc, node.$ref);
  }
  return { node: node && typeof node === 'object' ? node : undefined, ref };
}

/** Aplatis `allOf` (propriétés et `required` fusionnés). */
function flatten(doc: Json, node: Json, depth = 0): Json {
  const { node: s } = deref(doc, node);
  if (!s || !Array.isArray(s.allOf) || depth > 6) return s;
  const out: Json = { ...s, properties: { ...(s.properties ?? {}) }, required: [...(Array.isArray(s.required) ? s.required : [])] };
  delete out.allOf;
  for (const part of s.allOf) {
    const p = flatten(doc, part, depth + 1);
    if (!p) continue;
    Object.assign(out.properties, p.properties ?? {});
    if (Array.isArray(p.required)) out.required.push(...p.required);
    out.type ??= p.type;
    out.enum ??= p.enum;
    out.items ??= p.items;
  }
  return out;
}

function typeOf(s: Json): string | undefined {
  if (!s) return undefined;
  if (Array.isArray(s.type)) return s.type.filter((t: string) => t !== 'null').sort().join('|') || 'null';
  if (typeof s.type === 'string') return s.type;
  if (s.properties) return 'object';
  if (s.items) return 'array';
  return undefined;
}

interface Rel {
  kind: ApiSpecChange['kind'];
  /** Chemin relatif au schéma comparé : `.currency`, `[].id`, `''`. */
  sub: string;
  detail: string;
  breaking: boolean;
}

/** Comparateur de schémas mémoïsé par paire de `$ref`, protégé contre les cycles. */
class SchemaDiff {
  private memo = new Map<string, Rel[]>();
  private stack = new Set<string>();
  private budget = 20000;

  constructor(private a: Json, private b: Json) {}

  diff(x: Json, y: Json, dir: Dir, depth = 0): Rel[] {
    if (--this.budget < 0 || depth > 15) return [];
    const ra = deref(this.a, x);
    const rb = deref(this.b, y);
    // Mémo seulement si les DEUX côtés sont des `$ref` : face à un schéma inline, le même `$ref` donne un
    // résultat différent à chaque opération (extraction d'un schéma partagé, par exemple).
    const key = ra.ref && rb.ref ? `${dir}|${ra.ref}|${rb.ref}` : undefined;
    if (key) {
      const hit = this.memo.get(key);
      if (hit) return hit;
      if (this.stack.has(key)) return []; // cycle : déjà en cours de comparaison plus haut
      this.stack.add(key);
    }
    const out = this.compare(flatten(this.a, ra.node), flatten(this.b, rb.node), dir, depth);
    if (key) {
      this.stack.delete(key);
      this.memo.set(key, out);
    }
    return out;
  }

  private compare(sa: Json, sb: Json, dir: Dir, depth: number): Rel[] {
    const out: Rel[] = [];
    if (!sa || !sb) return out;
    const ta = typeOf(sa);
    const tb = typeOf(sb);
    if (ta && tb && ta !== tb) {
      out.push({ kind: 'modified', sub: '', detail: `Type ${ta} → ${tb}`, breaking: true });
      return out;
    }
    if (typeof sa.format === 'string' && typeof sb.format === 'string' && sa.format !== sb.format) {
      out.push({ kind: 'modified', sub: '', detail: `Format ${sa.format} → ${sb.format}`, breaking: true });
    }

    const ea = Array.isArray(sa.enum) ? sa.enum.map(String) : undefined;
    const eb = Array.isArray(sb.enum) ? sb.enum.map(String) : undefined;
    if (ea && eb) {
      const removed = ea.filter((v: string) => !eb.includes(v));
      const added = eb.filter((v: string) => !ea.includes(v));
      if (removed.length) out.push({ kind: 'modified', sub: '', detail: tr(`Valeur(s) d'énumération retirée(s) : ${removed.join(', ')}`, `Enum value(s) removed: ${removed.join(', ')}`), breaking: dir === 'request' });
      if (added.length) {
        out.push({
          kind: 'modified',
          sub: '',
          detail: tr(`Valeur(s) d'énumération ajoutée(s) : ${added.join(', ')}${dir === 'response' ? ' (les clients exhaustifs doivent les gérer)' : ''}`, `Enum value(s) added: ${added.join(', ')}${dir === 'response' ? ' (exhaustive clients must handle them)' : ''}`),
          breaking: false,
        });
      }
    } else if (!ea && eb && dir === 'request') {
      out.push({ kind: 'modified', sub: '', detail: tr(`Valeurs désormais limitées à : ${eb.join(', ')}`, `Values now restricted to: ${eb.join(', ')}`), breaking: true });
    }

    const pa = sa.properties && typeof sa.properties === 'object' ? sa.properties : {};
    const pb = sb.properties && typeof sb.properties === 'object' ? sb.properties : {};
    const reqA = new Set<string>(Array.isArray(sa.required) ? sa.required : []);
    const reqB = new Set<string>(Array.isArray(sb.required) ? sb.required : []);
    for (const name of [...new Set([...Object.keys(pa), ...Object.keys(pb)])].sort()) {
      const sub = `.${name}`;
      if (!(name in pb)) {
        out.push(
          dir === 'response'
            ? { kind: 'removed', sub, detail: tr('Propriété retirée de la réponse', 'Property removed from the response'), breaking: true }
            : { kind: 'removed', sub, detail: tr('Propriété retirée (désormais ignorée)', 'Property removed (now ignored)'), breaking: false },
        );
        continue;
      }
      if (!(name in pa)) {
        const required = reqB.has(name);
        const hasDefault = deref(this.b, pb[name]).node?.default !== undefined;
        out.push({
          kind: 'added',
          sub,
          detail: required ? (hasDefault ? tr('Nouvelle propriété obligatoire (avec valeur par défaut)', 'New required property (with default value)') : tr('Nouvelle propriété obligatoire', 'New required property')) : tr('Nouvelle propriété optionnelle', 'New optional property'),
          breaking: dir === 'request' && required && !hasDefault,
        });
        continue;
      }
      if (dir === 'request' && !reqA.has(name) && reqB.has(name)) out.push({ kind: 'modified', sub, detail: tr('Propriété devenue obligatoire', 'Property became required'), breaking: true });
      if (dir === 'response' && reqA.has(name) && !reqB.has(name)) out.push({ kind: 'modified', sub, detail: tr('Propriété devenue optionnelle (peut être absente)', 'Property became optional (may be missing)'), breaking: true });
      for (const r of this.diff(pa[name], pb[name], dir, depth + 1)) out.push({ ...r, sub: sub + r.sub });
    }
    if (sa.items && sb.items) for (const r of this.diff(sa.items, sb.items, dir, depth + 1)) out.push({ ...r, sub: '[]' + r.sub });
    return out;
  }
}

interface Operation {
  label: string;
  op: Json;
  params: Map<string, Json>;
}

/** Opérations indexées par `METHODE /chemin` (segments `{param}` normalisés pour l'appariement). */
function operations(doc: Json): Map<string, Operation> {
  const out = new Map<string, Operation>();
  const paths = doc?.paths && typeof doc.paths === 'object' ? doc.paths : {};
  for (const p of Object.keys(paths).sort()) {
    const item = deref(doc, paths[p]).node;
    if (!item) continue;
    for (const m of METHODS) {
      const op = item[m];
      if (!op || typeof op !== 'object') continue;
      const params = new Map<string, Json>();
      for (const raw of [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
        const prm = deref(doc, raw).node;
        if (prm?.name && prm.in) params.set(`${prm.in}:${prm.name}`, prm);
      }
      out.set(`${m.toUpperCase()} ${p.replace(/\{[^}]*\}/g, '{}')}`, { label: `${m.toUpperCase()} ${p}`, op, params });
    }
  }
  return out;
}

/** Opérations décrites par le contrat : `{ method: 'GET', path: '/orders/{id}' }`. */
export function operationList(doc: Json): { method: string; path: string }[] {
  return [...operations(doc ?? {}).values()].map((o) => {
    const sp = o.label.indexOf(' ');
    return { method: o.label.slice(0, sp), path: o.label.slice(sp + 1) };
  });
}

const JSON_TYPE = (content: Json): Json => {
  if (!content || typeof content !== 'object') return undefined;
  const key = Object.keys(content).find((k) => /json/i.test(k)) ?? Object.keys(content).sort()[0];
  return key ? content[key] : undefined;
};

function requestBody(doc: Json, o: Operation): { required: boolean; schema: Json } | undefined {
  const body = deref(doc, o.op.requestBody).node;
  if (body) return { required: !!body.required, schema: JSON_TYPE(body.content)?.schema };
  const swagger = [...o.params.values()].find((p) => p.in === 'body'); // Swagger 2
  return swagger ? { required: !!swagger.required, schema: swagger.schema } : undefined;
}

function responses(doc: Json, op: Json): Map<string, Json> {
  const out = new Map<string, Json>();
  const all = op.responses && typeof op.responses === 'object' ? op.responses : {};
  for (const code of Object.keys(all).sort()) {
    const r = deref(doc, all[code]).node;
    out.set(code, JSON_TYPE(r?.content)?.schema ?? r?.schema);
  }
  return out;
}

const paramSchema = (p: Json) => p.schema ?? (p.type ? { type: p.type, enum: p.enum, items: p.items, format: p.format } : undefined);

function security(doc: Json, op: Json): string {
  const reqs = Array.isArray(op.security) ? op.security : Array.isArray(doc.security) ? doc.security : [];
  return reqs
    .map((r: Json) => Object.keys(r ?? {}).sort().map((k) => (Array.isArray(r[k]) && r[k].length ? `${k}(${[...r[k]].sort().join(',')})` : k)).join(' + ') || 'aucune')
    .sort()
    .join(' | ');
}

export interface OpenApiDiff {
  changes: ApiSpecChange[];
  version: { base?: string; head?: string };
}

export function diffOpenApi(a: Json | undefined, b: Json | undefined): OpenApiDiff {
  const docA = a ?? {};
  const docB = b ?? {};
  const changes: ApiSpecChange[] = [];
  const push = (kind: ApiSpecChange['kind'], target: string, detail: string, breaking: boolean) => changes.push({ kind, target, detail, breaking });
  const sd = new SchemaDiff(docA, docB);
  const opsA = operations(docA);
  const opsB = operations(docB);

  const keys = [...new Set([...opsA.keys(), ...opsB.keys()])].sort((x, y) => {
    const [mx, px] = [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)];
    const [my, py] = [y.slice(0, y.indexOf(' ')), y.slice(y.indexOf(' ') + 1)];
    return cmp(px, py) || METHODS.indexOf(mx.toLowerCase()) - METHODS.indexOf(my.toLowerCase());
  });

  for (const key of keys) {
    const oa = opsA.get(key);
    const ob = opsB.get(key);
    if (!ob) {
      push('removed', oa!.label, tr('Opération retirée : les clients qui l’appellent échoueront', 'Operation removed: clients calling it will fail'), true);
      continue;
    }
    if (!oa) {
      push('added', ob.label, `${tr('Nouvelle opération', 'New operation')}${typeof ob.op.summary === 'string' ? `${tr(' : ', ': ')}${ob.op.summary}` : ''}`, false);
      continue;
    }
    const label = ob.label;
    if (oa.label !== ob.label) push('modified', label, tr(`Paramètre de chemin renommé (${oa.label})`, `Path parameter renamed (${oa.label})`), false);
    if (!oa.op.deprecated && ob.op.deprecated) push('modified', label, tr('Opération dépréciée', 'Operation deprecated'), false);

    // Paramètres (les paramètres de chemin sont couverts par l'appariement des chemins).
    for (const k of [...new Set([...oa.params.keys(), ...ob.params.keys()])].sort()) {
      const [where, name] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
      if (where === 'path' || where === 'body') continue;
      const target = `${label} · ${where}.${name}`;
      const pa = oa.params.get(k);
      const pb = ob.params.get(k);
      if (!pb) {
        push('removed', target, tr('Paramètre retiré (désormais ignoré)', 'Parameter removed (now ignored)'), false);
        continue;
      }
      if (!pa) {
        const breaking = !!pb.required && paramSchema(pb)?.default === undefined;
        push('added', target, pb.required ? tr('Nouveau paramètre obligatoire', 'New required parameter') : tr('Nouveau paramètre optionnel', 'New optional parameter'), breaking);
        continue;
      }
      if (!pa.required && pb.required) push('modified', target, tr('Paramètre devenu obligatoire', 'Parameter became required'), true);
      for (const r of sd.diff(paramSchema(pa), paramSchema(pb), 'request')) push(r.kind, target + r.sub, r.detail, r.breaking);
    }

    // Corps de requête.
    const ba = requestBody(docA, oa);
    const bb = requestBody(docB, ob);
    if (!ba && bb) push('added', `${label} · body`, bb.required ? tr('Corps de requête obligatoire ajouté', 'Required request body added') : tr('Corps de requête optionnel ajouté', 'Optional request body added'), bb.required);
    else if (ba && !bb) push('removed', `${label} · body`, tr('Corps de requête retiré', 'Request body removed'), false);
    else if (ba && bb) {
      if (!ba.required && bb.required) push('modified', `${label} · body`, tr('Corps de requête devenu obligatoire', 'Request body became required'), true);
      for (const r of sd.diff(ba.schema, bb.schema, 'request')) push(r.kind, `${label} · body${r.sub}`, r.detail, r.breaking);
    }

    // Réponses.
    const ra = responses(docA, oa.op);
    const rb = responses(docB, ob.op);
    for (const code of [...new Set([...ra.keys(), ...rb.keys()])].sort()) {
      const target = `${label} · réponse ${code}`;
      if (!rb.has(code)) push('removed', target, tr(`Code de réponse ${code} retiré`, `Response code ${code} removed`), /^2/.test(code));
      else if (!ra.has(code)) push('added', target, tr(`Nouveau code de réponse ${code}`, `New response code ${code}`), false);
      else for (const r of sd.diff(ra.get(code), rb.get(code), 'response')) push(r.kind, target + r.sub, r.detail, r.breaking);
    }

    // Sécurité effective (opération ou globale).
    const sa = security(docA, oa.op);
    const sb = security(docB, ob.op);
    if (sa !== sb) push('modified', `${label} · ${tr('sécurité', 'security')}`, `${tr('Sécurité :', 'Security:')} ${sa || tr('aucune', 'none')} → ${sb || tr('aucune', 'none')}`, !sa && !!sb);
  }

  // Schémas nommés ajoutés / retirés (leurs modifications apparaissent via les opérations qui les utilisent).
  const schemas = (d: Json) => (d.components?.schemas && typeof d.components.schemas === 'object' ? d.components.schemas : d.definitions && typeof d.definitions === 'object' ? d.definitions : {});
  const prefix = docB.definitions || docA.definitions ? 'definitions' : 'components.schemas';
  const sa = schemas(docA);
  const sb = schemas(docB);
  for (const name of [...new Set([...Object.keys(sa), ...Object.keys(sb)])].sort()) {
    if (!(name in sb)) push('removed', `${prefix}.${name}`, tr('Schéma retiré', 'Schema removed'), false);
    else if (!(name in sa)) push('added', `${prefix}.${name}`, tr('Nouveau schéma', 'New schema'), false);
  }

  const v = (d: Json) => (d.info?.version === undefined ? undefined : String(d.info.version));
  return { changes, version: { base: a ? v(docA) : undefined, head: b ? v(docB) : undefined } };
}
