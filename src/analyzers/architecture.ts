import YAML from 'yaml';
import type { AnalysisContext } from '../context.js';
import { extractImports, resolveImport, type ImportGraph, type RawImport, type ResolverEnv } from '../graph/imports.js';
import { defaultLayers } from '../map/detect.js';
import { MAP_FILE, UNMAPPED_PREFIX, validateMap, type MapModule, type MapRule, type ProjectMap } from '../map/project.js';
import type {
  ArchEdge, ArchitectureResult, ArchLayer, ArchModule, BlastRadius, FileChange, FileEdge, FileNode, Finding, ModuleStatus,
} from '../types/index.js';
import { finding } from './util.js';
import { count as plural, tr } from '../i18n.js';

// Spectre « architecture » : graphe des modules de la cartographie avant / après la PR, impact
// transitif des fichiers modifiés, règles de dépendance violées, cycles introduits et rayon d'impact.
// Tout est dérivé des graphes d'imports du contexte : aucune heuristique coûteuse, aucun réseau.

const MAX_FILE_NODES = 150;
const MAX_DEPENDENTS = 50;
const MAX_BLAST = 30;
const BLAST_WARNING = 25;
const MAX_EXAMPLES = 10;
/** Fichiers de DiffBoard lui-même : jamais attribués à un module. */
const TOOL_DIR = '.diffboard/';

type Pair = [string, string];

const SEP = '\u0000';
const key = (a: string, b: string) => a + SEP + b;
/** Comparaison par code UTF-16 : indépendante de la locale, donc stable d'une machine à l'autre. */
const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function push<K, V>(map: Map<K, V[]>, k: K, v: V) {
  const list = map.get(k);
  if (list) list.push(v);
  else map.set(k, [v]);
}

function countBy(paths: string[], moduleOf: (p: string) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of paths) {
    const m = moduleOf(p);
    out.set(m, (out.get(m) ?? 0) + 1);
  }
  return out;
}

/** Arêtes fichier→fichier d'un graphe, triées. */
function filePairs(graph: ImportGraph): Pair[] {
  const out: Pair[] = [];
  for (const from of [...graph.deps.keys()].sort(byStr)) {
    for (const to of [...graph.deps.get(from)!].sort(byStr)) out.push([from, to]);
  }
  return out;
}

/** Dépendants transitifs de `start`, niveau par niveau : les plus proches d'abord, ordre stable. */
export function dependentsOf(graph: ImportGraph, start: string): string[] {
  const seen = new Set([start]);
  const out: string[] = [];
  let level = [start];
  while (level.length) {
    const next: string[] = [];
    for (const f of level) {
      for (const d of graph.rdeps.get(f) ?? []) {
        if (seen.has(d)) continue;
        seen.add(d);
        next.push(d);
      }
    }
    next.sort(byStr);
    out.push(...next);
    level = next;
  }
  return out;
}

/** Composantes fortement connexes de plus d'un nœud (Tarjan), membres triés. */
export function stronglyConnected(adj: Map<string, Set<string>>): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const out: string[][] = [];
  // ponytail: récursif ; la profondeur est bornée par le nombre de modules (quelques centaines au plus).
  const visit = (v: string) => {
    index.set(v, counter);
    low.set(v, counter);
    counter++;
    stack.push(v);
    onStack.add(v);
    for (const w of [...(adj.get(v) ?? [])].sort(byStr)) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const scc: string[] = [];
    let w: string;
    do {
      w = stack.pop()!;
      onStack.delete(w);
      scc.push(w);
    } while (w !== v);
    if (scc.length > 1) out.push(scc.sort(byStr));
  };
  for (const v of [...adj.keys()].sort(byStr)) if (!index.has(v)) visit(v);
  return out.sort((a, b) => byStr(a.join(SEP), b.join(SEP)));
}

interface RuleTarget {
  id: string;
  layer?: string;
}

/** 2 = id de module, 1 = id de couche, 0 = joker `*`, -1 = ne correspond pas. */
function ruleScore(selector: string, m: RuleTarget): number {
  if (selector === m.id) return 2;
  if (m.layer !== undefined && selector === m.layer) return 1;
  return selector === '*' ? 0 : -1;
}

/**
 * Raison de la règle violée par la dépendance `from → to`, ou undefined.
 * La règle la plus spécifique gagne (module > couche > joker), puis la première déclarée :
 * une règle `allow: true` sur deux modules crée ainsi une exception à un interdit entre couches.
 */
export function ruleViolation(rules: MapRule[], from: RuleTarget, to: RuleTarget): string | undefined {
  let best: { score: number; rule: MapRule } | undefined;
  for (const rule of rules) {
    const a = ruleScore(rule.from, from);
    const b = ruleScore(rule.to, to);
    if (a < 0 || b < 0) continue;
    if (!best || a + b > best.score) best = { score: a + b, rule };
  }
  if (!best || best.rule.allow === true) return undefined;
  return best.rule.reason ? String(best.rule.reason) : tr(`Dépendance interdite par la cartographie (${best.rule.from} → ${best.rule.to}).`, `Dependency forbidden by the map (${best.rule.from} → ${best.rule.to}).`);
}

/** Import de `file` (et sa ligne, 1-based) qui se résout vers `target` dans l'environnement `env`. */
function importOf(env: ResolverEnv, file: string, text: string | undefined, target: string): { imp: RawImport; line?: number } | undefined {
  if (!text) return undefined;
  try {
    for (const imp of extractImports(file, text)) {
      if (!resolveImport(env, file, imp).includes(target)) continue;
      const i = text.split('\n').findIndex((l) => l.includes(imp.spec));
      return { imp, line: i >= 0 ? i + 1 : undefined };
    }
  } catch {
    /* analyse lexicale au mieux : un fichier illisible n'empêche pas le rapport */
  }
  return undefined;
}

const forbidden = (rules: MapRule[]) => new Map(rules.filter((r) => r.allow !== true).map((r) => [`${r.from} → ${r.to}`, r]));
const allowed = (rules: MapRule[]) => new Set(rules.filter((r) => r.allow === true).map((r) => `${r.from} → ${r.to}`));

/** Ce que la PR retire des garde-fous de la cartographie (règles, zones critiques). */
function relaxedMap(base: ProjectMap, head: ProjectMap): string[] {
  const out: string[] = [];
  const headForbidden = forbidden(head.rules);
  for (const [k, r] of forbidden(base.rules)) if (!headForbidden.has(k)) out.push(`${tr('Règle supprimée :', 'Rule removed:')} ${k}${r.reason ? ` (« ${r.reason} »)` : ''}`);
  const baseAllowed = allowed(base.rules);
  for (const k of allowed(head.rules)) if (!baseAllowed.has(k)) out.push(`${tr('Exception ajoutée :', 'Exception added:')} ${k}`);
  const headCritical = new Set(head.modules.filter((m) => m.critical).map((m) => m.id));
  for (const m of base.modules) if (m.critical && !headCritical.has(m.id)) out.push(`${tr('Module plus marqué critique :', 'Module no longer marked critical:')} ${m.name}`);
  for (const g of base.critical) if (!head.critical.includes(g)) out.push(`${tr('Zone critique retirée :', 'Critical area removed:')} ${g}`);
  return out.sort(byStr);
}

function unmappedModule(id: string): MapModule {
  const dir = id.slice(UNMAPPED_PREFIX.length);
  const root = dir === '(racine)';
  return {
    id,
    name: root ? tr('Fichiers racine', 'Root files') : dir,
    paths: [root ? '*' : `${dir}/**`],
    description: tr(`Fichiers non couverts par la cartographie (${root ? 'racine du dépôt' : `${dir}/`}).`, `Files not covered by the map (${root ? 'repository root' : `${dir}/`}).`),
  };
}

export async function analyzeArchitecture(ctx: AnalysisContext): Promise<ArchitectureResult> {
  const { map, moduleOf } = ctx;
  const headSet = new Set(ctx.headPaths);
  const renamed = new Map<string, string>();
  for (const f of ctx.files) if (f.status === 'renamed' && f.oldPath) renamed.set(f.oldPath, f.path);
  const ren = (p: string) => renamed.get(p) ?? p;
  const isTool = (p: string) => p.startsWith(TOOL_DIR);

  // ── Fichiers modifiés par module (un déplacement inter-modules compte pour les deux) ──
  const changedBy = new Map<string, FileChange[]>();
  for (const f of ctx.files) {
    if (isTool(f.path)) continue;
    push(changedBy, f.module, f);
    const old = f.oldPath ? moduleOf(f.oldPath) : f.module;
    if (old !== f.module) push(changedBy, old, f);
  }

  // ── Impact transitif des sources modifiées (graphe head ; base pour les fichiers supprimés) ──
  const seeds = ctx.files.filter((f) => f.kind === 'source' && !f.skippable && !isTool(f.path));
  const reach = new Map<string, { deps: string[]; direct: number }>();
  const impactedBy = new Map<string, Set<string>>();
  for (const s of seeds) {
    const gone = s.status === 'deleted';
    const graph = gone ? ctx.graph.base : ctx.graph.head;
    // Pour un fichier supprimé : ses anciens dépendants qui existent encore.
    const alive = (list: Iterable<string>) => (gone ? [...new Set([...list].map(ren))].filter((p) => headSet.has(p)) : [...list]);
    const deps = alive(dependentsOf(graph, s.path));
    reach.set(s.path, { deps, direct: alive(graph.rdeps.get(s.path) ?? []).length });
    for (const d of deps) {
      const m = moduleOf(d);
      if (m === s.module) continue;
      let set = impactedBy.get(m);
      if (!set) impactedBy.set(m, (set = new Set()));
      set.add(s.module);
    }
  }

  // ── Arêtes de modules agrégées depuis les arêtes fichier→fichier ──
  const headPairs = filePairs(ctx.graph.head);
  const basePairs = filePairs(ctx.graph.base);
  const headKeys = new Set(headPairs.map(([a, b]) => key(a, b)));
  // Un renommage n'est pas une nouvelle dépendance : la base est comparée avec les nouveaux chemins.
  const baseKeys = new Set(basePairs.map(([a, b]) => key(ren(a), ren(b))));
  const agg = new Map<string, { from: string; to: string; head: Pair[]; base: Pair[] }>();
  const slot = (from: string, to: string) => {
    const k = key(from, to);
    let e = agg.get(k);
    if (!e) agg.set(k, (e = { from, to, head: [], base: [] }));
    return e;
  };
  for (const p of headPairs) {
    const [a, b] = [moduleOf(p[0]), moduleOf(p[1])];
    if (a !== b) slot(a, b).head.push(p);
  }
  for (const p of basePairs) {
    const [a, b] = [moduleOf(p[0]), moduleOf(p[1])];
    if (a !== b) slot(a, b).base.push(p);
  }
  const headAdj = new Map<string, Set<string>>();
  const baseAdj = new Map<string, Set<string>>();
  for (const e of agg.values()) {
    for (const [adj, pairs] of [[headAdj, e.head], [baseAdj, e.base]] as const) {
      if (!pairs.length) continue;
      let set = adj.get(e.from);
      if (!set) adj.set(e.from, (set = new Set()));
      set.add(e.to);
    }
  }

  // ── Cycles introduits : composante du head non contenue dans une composante de la base ──
  const baseCycles = stronglyConnected(baseAdj).map((c) => new Set(c));
  const newCycles = stronglyConnected(headAdj).filter((c) => !baseCycles.some((b) => c.every((m) => b.has(m))));

  // ── Modules : cartographie + modules « hors cartographie » modifiés, impactés ou pris dans un nouveau cycle ──
  const headCount = countBy(ctx.headPaths, moduleOf);
  const baseCount = countBy(ctx.basePaths, moduleOf);
  const defs: MapModule[] = [...map.modules];
  const known = new Set(defs.map((m) => m.id));
  const extra = [...new Set([...changedBy.keys(), ...impactedBy.keys(), ...newCycles.flat()])].filter((id) => !known.has(id) && id.startsWith(UNMAPPED_PREFIX));
  defs.push(...extra.sort(byStr).map(unmappedModule));

  const statusOf = (id: string): ModuleStatus => {
    const changed = changedBy.get(id) ?? [];
    const h = headCount.get(id) ?? 0;
    const b = baseCount.get(id) ?? 0;
    if (changed.length && b === 0 && h > 0) return 'added';
    if (changed.length && h === 0 && b > 0) return 'deleted';
    if (changed.some((f) => !f.skippable)) return 'modified';
    return impactedBy.get(id)?.size ? 'impacted' : 'unchanged';
  };

  const modules: ArchModule[] = defs.map((m) => {
    const changed = changedBy.get(m.id) ?? [];
    const status = statusOf(m.id);
    const skippable = changed.filter((f) => f.skippable).length;
    const description = m.description ? String(m.description) : undefined;
    const mod: ArchModule = {
      id: m.id,
      name: String(m.name ?? m.id),
      description,
      layer: m.layer == null ? undefined : String(m.layer),
      paths: m.paths,
      owners: [m.owners ?? []].flat().map(String),
      critical: m.critical === true,
      fileCount: headCount.get(m.id) ?? 0,
      status,
      additions: changed.reduce((n, f) => n + f.additions, 0),
      deletions: changed.reduce((n, f) => n + f.deletions, 0),
      changedFiles: [...new Set(changed.map((f) => f.path))].sort(byStr),
      impactedBy: status === 'impacted' ? [...impactedBy.get(m.id)!].sort(byStr) : [],
      fanIn: 0,
      fanOut: 0,
    };
    if (!description) delete mod.description;
    if (skippable) mod.skippableFiles = skippable;
    if (m.id.startsWith(UNMAPPED_PREFIX)) mod.unmapped = true;
    return mod;
  });
  const moduleById = new Map(modules.map((m) => [m.id, m]));

  // Couplage au head, compté entre modules listés : cohérent avec `edges` (un dossier hors
  // cartographie non concerné par la PR n'apparaît pas, ses liens non plus).
  for (const e of agg.values()) {
    const [from, to] = [moduleById.get(e.from), moduleById.get(e.to)];
    if (!e.head.length || !from || !to) continue;
    from.fanOut++;
    to.fanIn++;
  }

  // ── Couches : ordre de la cartographie (doublons ignorés), puis couches référencées mais non déclarées ──
  const layers: ArchLayer[] = [];
  const addLayer = (id: string, name: string) => {
    if (!layers.some((l) => l.id === id)) layers.push({ id, name, order: layers.length });
  };
  for (const l of map.layers) addLayer(String(l.id), String(l.name ?? l.id));
  for (const m of modules) {
    if (m.layer !== undefined) addLayer(m.layer, defaultLayers().find((l) => l.id === m.layer)?.name ?? m.layer);
  }

  // ── Arêtes listées (entre modules connus) ──
  const edges: ArchEdge[] = [];
  const newPairsOf = new Map<string, Pair[]>();
  for (const e of [...agg.values()].sort((x, y) => byStr(x.from, y.from) || byStr(x.to, y.to))) {
    const from = moduleById.get(e.from);
    const to = moduleById.get(e.to);
    if (!from || !to) continue;
    const added = e.head.filter(([a, b]) => !baseKeys.has(key(a, b)));
    const removed = e.base.filter(([a, b]) => !headKeys.has(key(ren(a), ren(b))));
    const status: ArchEdge['status'] = e.head.length && e.base.length ? 'unchanged' : e.head.length ? 'added' : 'removed';
    const fresh = new Set(added);
    const examples = e.head.length ? [...added, ...e.head.filter((p) => !fresh.has(p))] : e.base;
    const edge: ArchEdge = { from: e.from, to: e.to, weight: e.head.length || e.base.length, status, imports: examples.slice(0, MAX_EXAMPLES) };
    if (added.length) edge.newImports = added.length;
    if (removed.length) edge.removedImports = removed.length;
    const violation = ruleViolation(map.rules, from, to);
    if (violation) edge.violation = violation;
    edges.push(edge);
    newPairsOf.set(key(e.from, e.to), added);
  }

  // ── Graphe de fichiers : fichiers de code modifiés + voisins directs ──
  const fileGraph = buildFileGraph(ctx, renamed);

  // ── Rayon d'impact ──
  const blastRadius: BlastRadius[] = [...reach]
    .filter(([, r]) => r.deps.length > 0)
    .map(([file, { deps, direct }]) => ({
      file,
      dependents: deps.slice(0, MAX_DEPENDENTS),
      total: deps.length,
      modules: [...new Set(deps.map(moduleOf))].sort(byStr),
      direct,
    }))
    .sort((a, b) => b.total - a.total || byStr(a.file, b.file))
    .slice(0, MAX_BLAST);

  // ── Constats ──
  const findings: Finding[] = [];
  const findingIds = new Map<string, string[]>();
  const report = (f: Finding, concerned: string[]) => {
    findings.push(f);
    for (const m of new Set(concerned)) push(findingIds, m, f.id);
  };
  const nameOf = (id: string) => moduleById.get(id)?.name ?? id;

  for (const e of edges) {
    if (!e.violation) continue;
    const fresh = newPairsOf.get(key(e.from, e.to)) ?? [];
    if (e.status !== 'added' && !fresh.length) continue; // violation préexistante : pas le sujet de cette PR
    const target = moduleById.get(e.to)!;
    const [first] = fresh.length ? fresh : (e.imports ?? []);
    const where = first ? importOf(ctx.env.head, first[0], ctx.readHead(first[0]), first[1]) : undefined;
    const sample = fresh.slice(0, 3).map(([a, b]) => `${a} → ${b}`);
    if (fresh.length > 3) sample.push(tr(`… et ${fresh.length - 3} autre(s)`, `… and ${fresh.length - 3} more`));
    report(
      finding(
        'architecture',
        target.critical ? 'critical' : 'warning',
        `rule:${e.from}->${e.to}`,
        e.status === 'added'
          ? tr(`Nouvelle dépendance interdite : ${nameOf(e.from)} → ${nameOf(e.to)}`, `New forbidden dependency: ${nameOf(e.from)} → ${nameOf(e.to)}`)
          : tr(`Nouveaux imports sur une dépendance interdite : ${nameOf(e.from)} → ${nameOf(e.to)}`, `New imports on a forbidden dependency: ${nameOf(e.from)} → ${nameOf(e.to)}`),
        { detail: [e.violation, ...sample].join('\n'), file: first?.[0], line: where?.line },
      ),
      [e.from, e.to],
    );
  }

  for (const cycle of newCycles) {
    const members = new Set(cycle);
    const closing = edges.filter((e) => members.has(e.from) && members.has(e.to) && (e.status === 'added' || e.newImports));
    const example = closing.map((e) => newPairsOf.get(key(e.from, e.to))?.[0]).find(Boolean);
    const names = cycle.map(nameOf);
    report(
      finding(
        'architecture',
        'warning',
        `cycle:${cycle.join(',')}`,
        cycle.length === 2
          ? tr(`Nouveau cycle de dépendances : ${names[0]} ⇄ ${names[1]}`, `New dependency cycle: ${names[0]} ⇄ ${names[1]}`)
          : tr(`Nouveau cycle de dépendances entre ${cycle.length} modules`, `New dependency cycle between ${cycle.length} modules`),
        {
          detail: [
            tr(`${names.join(', ')} dépendent désormais les uns des autres : ils ne peuvent plus évoluer ni être testés séparément.`, `${names.join(', ')} now depend on each other: they can no longer evolve or be tested separately.`),
            ...closing.map((e) => `${tr('Dépendance en cause :', 'Offending dependency:')} ${nameOf(e.from)} → ${nameOf(e.to)}`),
          ].join('\n'),
          file: example?.[0],
        },
      ),
      cycle,
    );
  }

  for (const b of blastRadius) {
    // Seuls les dépendants qui existaient avant la PR comptent : du code tout neuf n'est pas « impacté ».
    const existing = (reach.get(b.file)?.deps ?? []).filter((d) => ctx.fileByPath.get(d)?.status !== 'added').length;
    if (existing < BLAST_WARNING) continue;
    const mods = b.modules.map(nameOf);
    report(
      finding('architecture', 'warning', `blast:${b.file}`, tr(
        `Rayon d'impact élevé : ${plural(existing, 'fichier existant dépend', 'existing file depends', 'fichiers existants dépendent')} de ce fichier`,
        `High blast radius: ${plural(existing, 'fichier existant dépend', 'existing file depends', 'fichiers existants dépendent', 'existing files depend')} on this file`,
      ), {
        detail: tr(
          `Dépendants directs : ${b.direct ?? 0}. Modules touchés (${mods.length}) : ${mods.slice(0, 8).join(', ')}${mods.length > 8 ? '…' : ''}. Une régression ici se propage loin : vérifiez la compatibilité des exports.`,
          `Direct dependents: ${b.direct ?? 0}. Modules touched (${mods.length}): ${mods.slice(0, 8).join(', ')}${mods.length > 8 ? '…' : ''}. A regression here spreads far: check export compatibility.`,
        ),
        file: b.file,
      }),
      [moduleOf(b.file)],
    );
  }

  for (const m of modules) {
    if (!m.critical || !['added', 'modified', 'deleted'].includes(m.status)) continue;
    const first = (changedBy.get(m.id) ?? []).filter((f) => !f.skippable).map((f) => f.path).sort(byStr)[0];
    const detail = [m.description, m.owners.length ? `${tr('Relecture attendue :', 'Review expected from:')} ${m.owners.join(', ')}` : tr('Aucun responsable déclaré dans la cartographie (owners).', 'No owner declared in the map (owners).')];
    report(
      finding('architecture', 'info', `critical-module:${m.id}`, tr(`Zone critique modifiée : ${m.name}`, `Critical area changed: ${m.name}`), { detail: detail.filter(Boolean).join('\n'), file: first ?? m.changedFiles[0] }),
      [m.id],
    );
  }

  for (const b of brokenImports(ctx, headSet)) {
    const dest = renamed.get(b.gone);
    report(
      finding('architecture', 'critical', `broken-import:${b.importer}->${b.gone}`, tr(`Import cassé : ${b.gone} n'existe plus`, `Broken import: ${b.gone} no longer exists`), {
        detail: tr(
          `« ${b.spec} » ne se résout plus : le fichier a été ${dest ? `renommé en ${dest}` : 'supprimé'} par la PR, mais ${b.importer} l'importe toujours.`,
          `“${b.spec}” no longer resolves: the file was ${dest ? `renamed to ${dest}` : 'deleted'} by the PR, but ${b.importer} still imports it.`,
        ),
        file: b.importer,
        line: b.line,
      }),
      [moduleOf(b.importer), moduleOf(b.gone)],
    );
  }

  if (ctx.mapSource === 'file') {
    const outside = ctx.files.filter((f) => f.module.startsWith(UNMAPPED_PREFIX) && !f.skippable && f.kind !== 'docs' && !isTool(f.path));
    if (outside.length) {
      const ids = [...new Set(outside.map((f) => f.module))].sort(byStr);
      const dirs = ids.map((id) => (id === `${UNMAPPED_PREFIX}(racine)` ? tr('racine du dépôt', 'repository root') : `${id.slice(UNMAPPED_PREFIX.length)}/`));
      report(
        finding('architecture', 'info', 'unmapped', tr(`${plural(outside.length, 'fichier modifié', 'changed file', 'fichiers modifiés')} hors cartographie`, `${plural(outside.length, 'fichier modifié', 'changed file', 'fichiers modifiés', 'changed files')} outside the map`), {
          detail: tr(
            `Non couverts par ${MAP_FILE} : ${dirs.join(', ')}. Lancez « diffboard map --update » pour les rattacher à un module, puis précisez leur couche.`,
            `Not covered by ${MAP_FILE}: ${dirs.join(', ')}. Run “diffboard map --update” to attach them to a module, then set their layer.`,
          ),
          file: outside.map((f) => f.path).sort(byStr)[0],
        }),
        ids,
      );
    }
    const mapChange = ctx.fileByPath.get(MAP_FILE);
    if (mapChange && mapChange.status !== 'added') {
      let relaxed: string[] = [];
      try {
        relaxed = relaxedMap(validateMap(YAML.parse(ctx.readBase(MAP_FILE) ?? '')), map);
      } catch {
        /* cartographie de base invalide : rien à comparer */
      }
      if (relaxed.length) {
        report(
          finding('architecture', 'warning', 'map-relaxed', tr('La PR assouplit les garde-fous de la cartographie', 'The PR relaxes the map’s guardrails'), {
            detail: [...relaxed, tr('Les violations correspondantes ne sont plus signalées : vérifiez que ce changement est voulu.', 'The corresponding violations are no longer reported: check that this change is intended.')].join('\n'),
            file: MAP_FILE,
          }),
          [],
        );
      }
    }
  }

  for (const m of modules) {
    const ids = findingIds.get(m.id);
    if (ids) m.findingIds = [...new Set(ids)].sort(byStr);
  }

  return { layers, modules, edges, fileGraph, blastRadius, newCycles, findings };
}

/** Nom significatif d'un fichier pour le filtre lexical : `lib/db.ts` → db, `cart/index.ts` → cart. */
function stemOf(p: string): string {
  const parts = p.split('/');
  const name = parts[parts.length - 1].replace(/\.[^.]+$/, '');
  return ['index', '__init__', 'mod', 'main'].includes(name) && parts.length > 1 ? parts[parts.length - 2] : name;
}

/** Imports du head qui visaient un fichier supprimé (ou renommé) et ne se résolvent plus. */
function brokenImports(ctx: AnalysisContext, headSet: Set<string>): { importer: string; gone: string; spec: string; line?: number }[] {
  const gone = new Set(ctx.basePaths.filter((p) => !headSet.has(p)));
  if (!gone.size) return [];
  const candidates = new Set<string>();
  for (const d of gone) for (const x of ctx.graph.base.rdeps.get(d) ?? []) candidates.add(x);
  // Le graphe de base réutilise les dépendances du head pour les fichiers inchangés : leurs imports vers
  // un fichier disparu n'y figurent donc pas. On les retrouve par un filtre lexical sur les specs.
  // ponytail: ré-extraction des imports des fichiers inchangés, seulement quand la PR supprime des fichiers.
  const stems = new Set([...gone].map(stemOf));
  const parse = (file: string) => {
    try {
      return extractImports(file, ctx.readHead(file) ?? '');
    } catch {
      return [];
    }
  };
  for (const x of ctx.graph.head.deps.keys()) {
    if (candidates.has(x) || ctx.fileByPath.has(x)) continue;
    if (parse(x).some((imp) => [...imp.spec.split(/[/\\.:]+/), ...(imp.names ?? [])].some((t) => stems.has(t)))) candidates.add(x);
  }
  const out: { importer: string; gone: string; spec: string; line?: number }[] = [];
  for (const importer of [...candidates].sort(byStr)) {
    if (!headSet.has(importer) || !ctx.graph.head.deps.has(importer)) continue;
    const text = ctx.readHead(importer) ?? '';
    for (const imp of parse(importer)) {
      try {
        const targets = resolveImport(ctx.env.base, importer, imp).filter((t) => gone.has(t));
        if (!targets.length || resolveImport(ctx.env.head, importer, imp).length) continue;
        const i = text.split('\n').findIndex((l) => l.includes(imp.spec));
        for (const t of targets) out.push({ importer, gone: t, spec: imp.spec, line: i >= 0 ? i + 1 : undefined });
      } catch {
        /* analyse lexicale au mieux */
      }
    }
  }
  const seen = new Set<string>();
  return out.filter((b) => !seen.has(key(b.importer, b.gone)) && seen.add(key(b.importer, b.gone)));
}

/** Fichiers de code modifiés + voisins directs (dépendances et dépendants), plafonné à MAX_FILE_NODES. */
function buildFileGraph(ctx: AnalysisContext, renamed: Map<string, string>): ArchitectureResult['fileGraph'] {
  const { head, base } = ctx.graph;
  const ren = (p: string) => renamed.get(p) ?? p;
  const inGraph = (g: ImportGraph, p: string) => g.deps.has(p) || g.rdeps.has(p);
  const changed = ctx.files
    .filter((f) => f.kind !== 'lockfile' && f.kind !== 'generated' && !f.path.startsWith(TOOL_DIR))
    .filter((f) => inGraph(head, f.path) || inGraph(base, f.oldPath ?? f.path))
    .sort((a, b) => Number(!!a.skippable) - Number(!!b.skippable) || b.additions + b.deletions - (a.additions + a.deletions) || byStr(a.path, b.path));

  const nodes = new Map<string, FileNode>();
  for (const f of changed.slice(0, MAX_FILE_NODES)) nodes.set(f.path, { id: f.path, module: f.module, status: 'changed', change: f.status });

  // Voisins : dépendants (impactés) avant dépendances (contexte), puis par nombre de liens.
  const neighbours = new Map<string, { impacted: boolean; links: number }>();
  const touch = (p: string, impacted: boolean) => {
    if (nodes.has(p)) return;
    const n = neighbours.get(p) ?? { impacted: false, links: 0 };
    n.impacted ||= impacted;
    n.links++;
    neighbours.set(p, n);
  };
  for (const f of nodes.keys()) {
    for (const d of head.deps.get(f) ?? []) touch(d, false);
    for (const d of head.rdeps.get(f) ?? []) touch(d, true);
    if (ctx.fileByPath.get(f)?.status === 'deleted') {
      for (const d of base.deps.get(f) ?? []) touch(ren(d), false);
      for (const d of base.rdeps.get(f) ?? []) touch(ren(d), true);
    }
  }
  const ranked = [...neighbours].sort(([pa, a], [pb, b]) => Number(b.impacted) - Number(a.impacted) || b.links - a.links || byStr(pa, pb));
  for (const [p, n] of ranked) {
    if (nodes.size >= MAX_FILE_NODES) break;
    nodes.set(p, { id: p, module: ctx.moduleOf(p), status: n.impacted ? 'impacted' : 'context' });
  }
  const omitted = changed.length + neighbours.size - nodes.size;

  const headKeys = new Set<string>();
  const edges: FileEdge[] = [];
  for (const [from, targets] of head.deps) {
    if (!nodes.has(from)) continue;
    for (const to of targets) if (nodes.has(to)) headKeys.add(key(from, to));
  }
  const baseKeys = new Set<string>();
  for (const [fromRaw, targets] of base.deps) {
    const from = ren(fromRaw);
    if (!nodes.has(from)) continue;
    for (const t of targets) if (nodes.has(ren(t)) && ren(t) !== from) baseKeys.add(key(from, ren(t)));
  }
  for (const k of new Set([...headKeys, ...baseKeys])) {
    const [from, to] = k.split(SEP);
    edges.push({ from, to, status: headKeys.has(k) && baseKeys.has(k) ? 'unchanged' : headKeys.has(k) ? 'added' : 'removed' });
  }
  edges.sort((a, b) => byStr(a.from, b.from) || byStr(a.to, b.to));
  const out: ArchitectureResult['fileGraph'] = { nodes: [...nodes.values()].sort((a, b) => byStr(a.id, b.id)), edges };
  if (omitted > 0) out.omitted = omitted;
  return out;
}
