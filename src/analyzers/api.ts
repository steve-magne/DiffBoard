import type { AnalysisContext } from '../context.js';
import { extractExports, type ExportedSymbol } from '../graph/symbols.js';
import type { ApiEndpoint, ApiResult, ApiSpec, FileChange, Finding, PublicApiChange } from '../types/index.js';
import { extractEndpoints, HTTP_METHODS, isRouteFile, pathKey, type RawEndpoint } from './api/endpoints.js';
import { diffGraphql } from './api/graphql.js';
import { diffOpenApi, looksLikeOpenApi, operationList, parseOpenApi, readOpenApi } from './api/openapi.js';
import { diffProto } from './api/protobuf.js';
import { isCompatibleSignature, signatureNote } from './api/signature.js';
import { escapeRe } from './deps/manifests.js';
import { redact } from './security.js';
import { cmp, finding, sortFindings, uniqueFindings } from './util.js';
import { bullets, count as plural, list, tr } from '../i18n.js';

// Spectre « API & contrats » : diff des contrats (OpenAPI, GraphQL, Protobuf), endpoints déclarés
// dans le code et API publique des modules (symboles exportés et leurs importeurs).


const OPENAPI_NAME = /(^|\/)[^/]*(openapi|swagger)[^/]*\.(ya?ml|json)$/i;
const MAX_SPEC_CANDIDATES = 20;

// ───────────────────────────── Contrats ─────────────────────────────

function specFormat(path: string, text: string | undefined): ApiSpec['format'] | undefined {
  if (/\.(graphql|graphqls|gql)$/i.test(path)) return 'graphql';
  if (/\.proto$/i.test(path)) return 'protobuf';
  if (/\.(ya?ml|json)$/i.test(path) && looksLikeOpenApi(text)) return 'openapi';
  return undefined;
}

interface SpecDocs {
  spec: ApiSpec;
  /** Documents OpenAPI parsés (pour le croisement avec les endpoints du code). */
  base?: unknown;
  head?: unknown;
}

function analyzeSpec(ctx: AnalysisContext, f: FileChange): SpecDocs | undefined {
  if (f.binary || f.kind === 'lockfile') return undefined;
  const basePath = f.oldPath ?? f.path;
  const baseText = f.status === 'added' ? undefined : ctx.readBase(basePath);
  const headText = f.status === 'deleted' ? undefined : ctx.readHead(f.path);
  const format = specFormat(f.path, headText ?? baseText);
  if (!format) return undefined;
  const status: ApiSpec['status'] = f.status === 'added' || f.status === 'deleted' ? f.status : 'modified';
  const spec: ApiSpec = { file: f.path, format, status, changes: [] };
  try {
    if (format === 'graphql') spec.changes = diffGraphql(baseText, headText);
    else if (format === 'protobuf') spec.changes = diffProto(baseText, headText);
    else {
      const base = readOpenApi(basePath, baseText);
      const head = readOpenApi(f.path, headText);
      // Lisible des deux côtés mais sans `openapi:` / `swagger:` versionné au premier niveau : pas un contrat.
      if (base === undefined && head === undefined) return undefined;
      if (head === null) spec.error = tr('Contrat illisible au head (YAML/JSON invalide) : comparaison impossible.', 'Contract unreadable at head (invalid YAML/JSON): comparison impossible.');
      else if (base === null) spec.error = tr('Version de base illisible : comparaison impossible.', 'Base version unreadable: comparison impossible.');
      else {
        const diff = diffOpenApi(base, head);
        spec.changes = diff.changes;
        if (diff.version.base !== undefined || diff.version.head !== undefined) spec.version = diff.version;
      }
      return { spec, base: base ?? undefined, head: head ?? undefined };
    }
  } catch {
    spec.changes = [];
    spec.error = tr('Analyse du contrat impossible.', 'Contract analysis failed.');
  }
  return { spec };
}

/** Une montée majeure de `info.version` signale-t-elle la rupture aux clients ? */
function majorOf(v: string | undefined): number | undefined {
  const m = v?.match(/^\D*(\d+)/);
  return m ? Number(m[1]) : undefined;
}

function specFindings(s: ApiSpec): Finding[] {
  if (s.error && s.status !== 'deleted') {
    return [finding('api', 'warning', `spec-invalid:${s.file}`, tr(`Contrat ${s.file} illisible`, `Contract ${s.file} unreadable`), { detail: `${s.error} ${tr('Les clients générés et la documentation ne pourront pas être produits.', 'Generated clients and documentation cannot be produced.')}`, file: s.file })];
  }
  const breaking = s.changes.filter((c) => c.breaking);
  if (!breaking.length) return [];
  const title = s.status === 'deleted'
    ? tr(`Contrat supprimé : ${s.file}`, `Contract deleted: ${s.file}`)
    : tr(`${s.file} : ${plural(breaking.length, 'changement cassant', 'breaking change', 'changements cassants')} du contrat`, `${s.file}: ${plural(breaking.length, 'changement cassant', 'breaking contract change', 'changements cassants', 'breaking contract changes')}`);
  const lines = [bullets(breaking.map((c) => `${c.target} — ${c.detail}`))];
  const [vb, vh] = [majorOf(s.version?.base), majorOf(s.version?.head)];
  if (s.status === 'modified' && vb !== undefined && vh !== undefined && vh <= vb) {
    lines.push(tr(`La version du contrat passe de ${s.version!.base} à ${s.version!.head} : sans montée majeure, rien ne prévient les clients de la rupture.`, `The contract version goes from ${s.version!.base} to ${s.version!.head}: without a major bump, nothing warns clients of the break.`));
  }
  lines.push(s.status === 'deleted'
    ? tr('Les clients qui s’appuient sur ce contrat (SDK générés, partenaires) perdent leur référence : vérifiez qu’il est remplacé ailleurs.', 'Clients relying on this contract (generated SDKs, partners) lose their reference: check that it is replaced elsewhere.')
    : tr('Les clients existants (front, applications mobiles, partenaires) casseront s’ils ne sont pas mis à jour en même temps. Prévoyez une version, une dépréciation ou un champ optionnel.', 'Existing clients (frontend, mobile apps, partners) will break unless updated at the same time. Plan a version, a deprecation or an optional field.'));
  return [finding('api', 'critical', `breaking:${s.file}`, title, { detail: lines.join('\n'), file: s.file })];
}

// ───────────────────────────── Endpoints ─────────────────────────────

const METHOD_ORDER = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'WS', '*'];
const endpointKey = (e: { method: string; path: string }) => `${e.method} ${pathKey(e.path)}`;

/** Lignes [début, fin] de chaque endpoint : de sa déclaration à la suivante (ponytail: approximation). */
function ranges(list: RawEndpoint[]): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  for (const e of list) {
    const next = list.find((x) => x.line > e.line);
    out.set(endpointKey(e), [e.line, next ? next.line - 1 : Infinity]);
  }
  return out;
}

function fileEndpoints(ctx: AnalysisContext, f: FileChange): ApiEndpoint[] {
  if (f.binary || f.kind !== 'source') return [];
  const basePath = f.oldPath ?? f.path;
  const before = f.status === 'added' ? [] : extractEndpoints(basePath, ctx.readBase(basePath));
  const after = f.status === 'deleted' ? [] : extractEndpoints(f.path, ctx.readHead(f.path));
  if (!before.length && !after.length) return [];

  const added = new Set<number>();
  const removed = new Set<number>();
  for (const h of f.hunks) {
    for (const l of h.lines) {
      if (l.type === 'add' && l.newLine !== undefined) added.add(l.newLine);
      if (l.type === 'del' && l.oldLine !== undefined) removed.add(l.oldLine);
    }
  }
  const hit = (r: [number, number] | undefined, lines: Set<number>) => !!r && [...lines].some((n) => n >= r[0] && n <= r[1]);
  const rBefore = ranges(before);
  const rAfter = ranges(after);
  const beforeKeys = new Map(before.map((e) => [endpointKey(e), e]));
  const afterKeys = new Map(after.map((e) => [endpointKey(e), e]));

  const out: ApiEndpoint[] = [];
  for (const [key, e] of afterKeys) {
    const old = beforeKeys.get(key);
    const base = { method: e.method, path: e.path, file: f.path, line: e.line, framework: e.framework };
    if (!old) out.push({ ...base, status: 'added' });
    else if (hit(rAfter.get(key), added) || hit(rBefore.get(key), removed)) out.push({ ...base, status: 'modified' });
  }
  for (const [key, e] of beforeKeys) {
    if (!afterKeys.has(key)) out.push({ method: e.method, path: e.path, file: f.path, framework: e.framework, status: 'removed' });
  }
  return out;
}

/** Un endpoint retiré d'un fichier et ajouté dans un autre est un déplacement, pas un retrait. */
function pairMoves(list: ApiEndpoint[]): ApiEndpoint[] {
  const removed = list.filter((e) => e.status === 'removed');
  const consumed = new Set<ApiEndpoint>();
  for (const a of list) {
    if (a.status !== 'added') continue;
    const twins = removed.filter((r) => !consumed.has(r) && r.file !== a.file && endpointKey(r) === endpointKey(a));
    if (twins.length !== 1) continue;
    consumed.add(twins[0]);
    a.status = 'modified';
    a.movedFrom = twins[0].file;
  }
  return list.filter((e) => !consumed.has(e));
}

type OpIndex = { file: string; keys: Set<string> }[];

function opIndex(docs: { file: string; doc: unknown }[]): OpIndex {
  return docs.map(({ file, doc }) => ({ file, keys: new Set(operationList(doc).map((o) => `${o.method} ${pathKey(o.path)}`)) }));
}

/** Contrats qui décrivent l'endpoint (correspondance par suffixe de chemin : préfixe `/api`, `servers`…). */
function describedBy(index: OpIndex, e: ApiEndpoint): string[] {
  const p = pathKey(e.path);
  return index
    .filter(({ keys }) =>
      [...keys].some((k) => {
        const sp = k.indexOf(' ');
        const [m, op] = [k.slice(0, sp), k.slice(sp + 1)];
        if (e.method !== '*' && m !== e.method) return false;
        return op === p || (op !== '/' && p !== '/' && (p.endsWith(op) || op.endsWith(p)));
      }),
    )
    .map((x) => x.file);
}

// ───────────────────────────── API publique ─────────────────────────────

const CHANGE_RANK = { removed: 0, modified: 1, added: 2 } as const;

/** Importeurs du fichier au head qui mentionnent encore le symbole. ponytail: simple recherche du nom. */
function usersOf(ctx: AnalysisContext, f: FileChange, name: string): string[] {
  const importers = ctx.graph.head.rdeps.get(f.path);
  if (!importers?.size) return [];
  if (name === 'default') return [...importers].sort(); // import par défaut : nom local libre
  const re = new RegExp(`(^|[^\\w$])${escapeRe(name)}(?![\\w$])`);
  return [...importers].filter((p) => p !== f.path && re.test(ctx.readHead(p) ?? '')).sort();
}

function publicApiOf(ctx: AnalysisContext, f: FileChange): PublicApiChange[] {
  if (f.kind !== 'source' || !f.symbols?.length) return [];
  const basePath = f.oldPath ?? f.path;
  const dependents = f.status === 'deleted' ? ctx.graph.base.rdeps.get(basePath)?.size ?? 0 : ctx.graph.head.rdeps.get(f.path)?.size ?? 0;
  let sigs: { before: Map<string, ExportedSymbol>; after: Map<string, ExportedSymbol> } | undefined;
  const signatures = () =>
    (sigs ??= {
      before: new Map(extractExports(basePath, (f.status === 'added' ? undefined : ctx.readBase(basePath)) ?? '').map((s) => [s.name, s])),
      after: new Map(extractExports(f.path, (f.status === 'deleted' ? undefined : ctx.readHead(f.path)) ?? '').map((s) => [s.name, s])),
    });
  // Les handlers de route (`export async function GET`) figurent déjà parmi les endpoints.
  const routeFile = isRouteFile(f.path);
  return f.symbols.filter((s) => !(routeFile && (HTTP_METHODS.has(s.name) || s.name === 'default'))).map((s) => {
    const { before, after } = signatures();
    const entry: PublicApiChange = { file: f.path, symbol: s.name, kind: s.kind, change: s.change, dependents };
    if (s.line !== undefined && s.change !== 'removed') entry.line = s.line;
    const sig = { before: s.change === 'added' ? undefined : before.get(s.name)?.signature, after: s.change === 'removed' ? undefined : after.get(s.name)?.signature };
    // La déclaration est recopiée telle quelle (onglet API, détail du constat) : `export const KEY = "sk_live_…"` y serait en clair.
    if (sig.before || sig.after) entry.signature = { before: sig.before && redact(sig.before), after: sig.after && redact(sig.after) };
    if (s.change === 'modified') {
      entry.compatible = isCompatibleSignature(s.kind, f.language, sig.before, sig.after);
      const note = entry.compatible ? undefined : signatureNote(s.name, f.path, sig.before, sig.after);
      if (note) entry.note = note;
    }
    // Le fichier supprimé est couvert par l'architecture (imports cassés) : seuls les fichiers encore présents comptent ici.
    if (s.change !== 'added' && f.status !== 'deleted' && dependents > 0 && !entry.compatible) {
      const users = usersOf(ctx, f, s.name);
      if (users.length) entry.usedBy = users;
    }
    return entry;
  });
}

function publicApiFindings(entries: PublicApiChange[]): Finding[] {
  const out: Finding[] = [];
  const byFile = new Map<string, PublicApiChange[]>();
  for (const e of entries) if (e.usedBy?.length) byFile.set(e.file, [...(byFile.get(e.file) ?? []), e]);
  for (const [file, items] of [...byFile].sort(([a], [b]) => cmp(a, b))) {
    // Une méthode s'appelle `x.nom(…)` : le nom seul (`Update`, `save`) se retrouve chez d'autres types, la
    // recherche lexicale ne permet pas de conclure. ponytail: avertissement au lieu de critique, un typage trancherait.
    const removed = items.filter((e) => e.change === 'removed' && e.kind !== 'method');
    const methods = items.filter((e) => e.change === 'removed' && e.kind === 'method');
    const modified = items.filter((e) => e.change === 'modified');
    if (methods.length) {
      const users = [...new Set(methods.flatMap((e) => e.usedBy!))].sort();
      out.push(
        finding('api', 'warning', `method-removed:${file}`, tr(
          `${methods.length > 1 ? 'Méthodes retirées' : 'Méthode retirée'} : ${list(methods.map((e) => e.symbol), 3)} (nom encore présent dans ${plural(users.length, 'fichier', 'file')})`,
          `${methods.length > 1 ? 'Methods removed' : 'Method removed'}: ${list(methods.map((e) => e.symbol), 3)} (name still present in ${plural(users.length, 'fichier', 'file')})`,
        ), {
          detail: `${bullets(methods.map((e) => `${e.symbol} — ${tr('nom présent dans', 'name present in')} ${list(e.usedBy!, 4)}`))}\n${tr('Le nom peut désigner la méthode d’un autre type : vérifiez que ces appels ne visent pas la méthode retirée.', 'The name may refer to another type’s method: check that these calls do not target the removed method.')}`,
          file,
        }),
      );
    }
    if (removed.length) {
      const names = removed.map((e) => e.symbol);
      out.push(
        finding('api', 'critical', `export-removed:${file}`, tr(
          `${names.length > 1 ? `Exports retirés encore utilisés` : `Export « ${names[0]} » retiré mais encore utilisé`} : ${file}`,
          `${names.length > 1 ? 'Removed exports still used' : `Export “${names[0]}” removed but still used`}: ${file}`,
        ), {
          detail: `${bullets(removed.map((e) => `${e.symbol} — ${tr('utilisé par', 'used by')} ${list(e.usedBy!, 4)}`))}\n${tr('Ces fichiers ne compileront plus (ou planteront à l’exécution) : mettez-les à jour dans la même PR ou conservez un alias déprécié.', 'These files will no longer compile (or will crash at runtime): update them in the same PR or keep a deprecated alias.')}`,
          file,
        }),
      );
    }
    if (modified.length) {
      const names = modified.map((e) => e.symbol);
      const users = [...new Set(modified.flatMap((e) => e.usedBy!))].sort();
      out.push(
        finding('api', 'warning', `signature:${file}`, tr(`Signature modifiée de ${list(names, 3)} (${plural(users.length, 'fichier appelant', 'calling file', 'fichiers appelants')})`, `Signature changed for ${list(names, 3)} (${plural(users.length, 'fichier appelant', 'calling file', 'fichiers appelants')})`), {
          // La note dit quoi vérifier ; à défaut, on montre la déclaration avant → après.
          detail: `${bullets(modified.map((e) => (e.note ? `${e.symbol} — ${e.note}` : `${e.symbol} : ${e.signature?.before ?? '?'}  →  ${e.signature?.after ?? '?'}`)), 5)}\n${tr('Appelants à vérifier :', 'Callers to check:')} ${list(users)}.`,
          file,
          line: modified[0].line,
        }),
      );
    }
  }
  return out;
}

// ───────────────────────────── Orchestration ─────────────────────────────

export async function analyzeApi(ctx: AnalysisContext): Promise<ApiResult> {
  const findings: Finding[] = [];

  // Contrats modifiés.
  const specDocs: SpecDocs[] = [];
  for (const f of ctx.files) {
    const s = analyzeSpec(ctx, f);
    if (s) specDocs.push(s);
  }
  const specs = specDocs.map((s) => s.spec).sort((a, b) => cmp(a.file, b.file));
  for (const s of specs) findings.push(...specFindings(s));

  // Endpoints du code.
  let endpoints: ApiEndpoint[] = [];
  for (const f of ctx.files) {
    try {
      endpoints.push(...fileEndpoints(ctx, f));
    } catch {
      /* fichier inattendu : ignoré */
    }
  }
  endpoints = pairMoves(endpoints).sort(
    (a, b) => cmp(a.path, b.path) || METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method) || cmp(a.file, b.file),
  );

  // Croisement avec les contrats OpenAPI du dépôt (modifiés ou non par la PR).
  const changedSpecs = new Set(specs.map((s) => s.file));
  const parsed = (side: 'base' | 'head') => {
    const docs = specDocs.filter((s) => s.spec.format === 'openapi' && s[side]).map((s) => ({ file: s.spec.file, doc: s[side] }));
    const paths = side === 'head' ? ctx.headPaths : ctx.basePaths;
    const read = side === 'head' ? ctx.readHead : ctx.readBase;
    for (const p of paths.filter((x) => OPENAPI_NAME.test(x) && !changedSpecs.has(x) && !/(^|\/)node_modules\//.test(x)).slice(0, MAX_SPEC_CANDIDATES)) {
      const doc = parseOpenApi(p, read(p));
      if (doc) docs.push({ file: p, doc });
    }
    return docs;
  };
  const headDocs = parsed('head');
  const headIndex = opIndex(headDocs);
  const baseIndex = opIndex(parsed('base'));
  for (const e of endpoints) {
    const index = e.status === 'removed' ? baseIndex : headIndex;
    if (index.length && e.method !== '*' && e.method !== 'WS') e.documented = describedBy(index, e).length > 0;
  }

  // Constats sur les endpoints.
  const removedByFile = new Map<string, ApiEndpoint[]>();
  for (const e of endpoints) if (e.status === 'removed') removedByFile.set(e.file, [...(removedByFile.get(e.file) ?? []), e]);
  for (const [file, items] of [...removedByFile].sort(([a], [b]) => cmp(a, b))) {
    const labels = items.map((e) => `${e.method === '*' ? tr('Toutes méthodes', 'All methods') : e.method} ${e.path}`);
    const notes: string[] = [];
    const stillDocumented = [...new Set(items.flatMap((e) => (e.method === '*' ? [] : describedBy(headIndex, e))))].sort();
    const removedInSpec = items.filter((e) => e.documented && !describedBy(headIndex, e).length);
    if (stillDocumented.length) notes.push(tr(`Le contrat ${list(stillDocumented)} le décrit encore : mettez-le à jour ou rétablissez l’endpoint.`, `Contract ${list(stillDocumented)} still describes it: update it or restore the endpoint.`));
    else if (removedInSpec.length) notes.push(tr('Le retrait est reflété dans le contrat OpenAPI (voir le changement cassant correspondant).', 'The removal is reflected in the OpenAPI contract (see the matching breaking change).'));
    findings.push(
      finding('api', 'warning', `endpoint-removed:${file}`, items.length > 1 ? `${plural(items.length, 'endpoint retiré', 'endpoint removed', 'endpoints retirés', 'endpoints removed')} : ${list(labels, 3)}` : tr(`Endpoint retiré : ${labels[0]}`, `Endpoint removed: ${labels[0]}`), {
        detail: [tr('Les appelants (front, applications mobiles, partenaires, webhooks) recevront une 404. Vérifiez qu’aucun client ne l’utilise encore ou prévoyez une période de dépréciation.', 'Callers (frontend, mobile apps, partners, webhooks) will get a 404. Check that no client still uses it or plan a deprecation period.'), ...notes].join('\n'),
        file,
      }),
    );
  }

  const undocumented = endpoints.filter((e) => e.status === 'added' && e.documented === false);
  if (undocumented.length) {
    const contracts = list(headDocs.map((d) => d.file));
    findings.push(
      finding('api', 'info', 'undocumented', tr(`${plural(undocumented.length, 'nouvel endpoint absent', 'new endpoint', 'nouveaux endpoints absents')} du contrat OpenAPI`, `${plural(undocumented.length, 'nouvel endpoint absent', 'new endpoint', 'nouveaux endpoints absents', 'new endpoints')} missing from the OpenAPI contract`), {
        detail: `${bullets(undocumented.map((e) => `${e.method} ${e.path} (${e.file})`))}\n${tr(`Ajoutez-les à ${contracts} pour que la documentation et les clients générés restent à jour.`, `Add them to ${contracts} so that documentation and generated clients stay up to date.`)}`,
        file: undocumented[0].file,
        line: undocumented[0].line,
      }),
    );
  }

  const modified = endpoints.filter((e) => e.status === 'modified' && !e.movedFrom);
  const staleContracts = specs.some((s) => s.format === 'openapi') ? [] : headDocs.map((d) => d.file);
  if (modified.length && staleContracts.length) {
    findings.push(
      finding('api', 'info', 'spec-stale', tr(`${plural(modified.length, 'endpoint modifié', 'endpoint changed', 'endpoints modifiés')} sans mise à jour du contrat ${list(staleContracts, 2)}`, `${plural(modified.length, 'endpoint modifié', 'endpoint changed', 'endpoints modifiés', 'endpoints changed')} without updating contract ${list(staleContracts, 2)}`), {
        detail: `${bullets(modified.map((e) => `${e.method} ${e.path} (${e.file})`))}\n${tr('Si les paramètres, le corps ou les réponses changent, le contrat doit suivre ; sinon, rien à faire.', 'If parameters, body or responses change, the contract must follow; otherwise, nothing to do.')}`,
        file: modified[0].file,
        line: modified[0].line,
      }),
    );
  }

  // API publique des modules.
  const publicApi = ctx.files
    .flatMap((f) => {
      try {
        return publicApiOf(ctx, f);
      } catch {
        return [];
      }
    })
    .sort(
      (a, b) =>
        CHANGE_RANK[a.change] - CHANGE_RANK[b.change] || b.dependents - a.dependents || cmp(a.file, b.file) || cmp(a.symbol, b.symbol),
    );
  findings.push(...publicApiFindings(publicApi));

  return { specs, endpoints, publicApi, findings: sortFindings(uniqueFindings(findings)) };
}

