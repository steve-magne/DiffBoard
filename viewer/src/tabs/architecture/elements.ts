import type { ElementDefinition } from 'cytoscape';
import type { ArchEdge, ArchitectureResult, ArchModule } from '../../../../src/types/index.js';
import { fmt, plural, STATUS_LABEL } from '../../format';
import { laneLayout, routeKey, segmentStyle, type Point } from './layout';
import { tr } from '../../../../src/i18n.js';

// Construction des éléments Cytoscape des deux vues (Modules, Fichiers) à partir du rapport.

export type Selection =
  | { kind: 'module'; id: string }
  | { kind: 'edge'; from: string; to: string }
  | { kind: 'file'; path: string }
  | undefined;

export const NONE_LANE = '~none';
export const UNMAPPED_LANE = '~unmapped';
export const CHANGED_STATUSES = new Set(['added', 'modified', 'deleted']);

export const moduleCyId = (id: string) => `m:${id}`;
export const edgeCyId = (from: string, to: string) => `e:${JSON.stringify([from, to])}`;
export const fileCyId = (path: string) => `f:${path}`;

export function selectionCyId(sel: Selection): string | undefined {
  if (!sel) return undefined;
  if (sel.kind === 'module') return moduleCyId(sel.id);
  if (sel.kind === 'file') return fileCyId(sel.path);
  return edgeCyId(sel.from, sel.to);
}

/** Traduit un id Cytoscape (clic dans le graphe) en sélection. */
export function parseCyId(id: string): Selection {
  if (id.startsWith('m:')) return { kind: 'module', id: id.slice(2) };
  if (id.startsWith('f:')) return { kind: 'file', path: id.slice(2) };
  if (id.startsWith('e:')) {
    try {
      const [from, to] = JSON.parse(id.slice(2)) as [string, string];
      return { kind: 'edge', from, to };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function laneOf(m: ArchModule, layers: Set<string>): string {
  if (m.unmapped) return UNMAPPED_LANE;
  return m.layer && layers.has(m.layer) ? m.layer : NONE_LANE;
}

export function laneName(arch: ArchitectureResult, lane: string): string {
  if (lane === UNMAPPED_LANE) return tr('Hors cartographie', 'Outside the map');
  if (lane === NONE_LANE) return tr('Sans couche', 'No layer');
  return arch.layers.find((l) => l.id === lane)?.name ?? lane;
}

/** Modules affichables : on masque les modules vides et inchangés de la cartographie. */
export function displayableModules(arch: ArchitectureResult): ArchModule[] {
  return arch.modules.filter((m) => m.fileCount > 0 || m.status !== 'unchanged');
}

/** « Seulement l'impact » : modules modifiés et impactés, plus leurs voisins directs. */
export function visibleModules(arch: ArchitectureResult, impactOnly: boolean): Set<string> {
  const shown = new Set(displayableModules(arch).map((m) => m.id));
  if (!impactOnly) return shown;
  const focus = new Set(arch.modules.filter((m) => shown.has(m.id) && m.status !== 'unchanged').map((m) => m.id));
  const out = new Set(focus);
  for (const e of arch.edges) {
    if (focus.has(e.from) && shown.has(e.to)) out.add(e.to);
    if (focus.has(e.to) && shown.has(e.from)) out.add(e.from);
  }
  return out;
}

/** Arêtes appartenant à un cycle introduit par la PR. */
export function cycleEdges(arch: ArchitectureResult): Set<string> {
  const out = new Set<string>();
  for (const cycle of arch.newCycles) {
    const members = new Set(cycle);
    for (const e of arch.edges) if (e.status !== 'removed' && members.has(e.from) && members.has(e.to)) out.add(edgeCyId(e.from, e.to));
  }
  return out;
}

export const edgeLabel = (e: ArchEdge) => `${plural(e.weight, 'import', 'import')}${e.newImports && e.status !== 'added' ? ` · +${fmt(e.newImports)}` : ''}`;

const edgeWidth = (weight: number) => 1.3 + Math.min(2.7, Math.log2(Math.max(1, weight)));
// ponytail: largeur de texte estimée (≈ 7 px par caractère à 12,5 px) ; mesurer via canvas si besoin.
const textWidth = (s: string, perChar: number) => s.length * perChar;
const LABEL_COLUMN = 150;
/** Demi-hauteur d'un module (hauteur 50 dans la feuille de style) + marge. */
const CLEARANCE = 33;
/** Demi-longueur du « canal » vertical d'une arête dans un couloir intermédiaire. */
const CHANNEL = 20;

/**
 * Distance de contrôle de l'arc entre deux modules d'une même rangée : il passe au-dessus des modules
 * intermédiaires au lieu de les traverser. L'arc est une courbe de Bézier quadratique symétrique :
 * x varie linéairement avec t et l'écart à la corde vaut 2t(1−t)·d.
 */
export function arcDistance(src: Point, tgt: Point, row: { x: number; half: number }[]): number {
  const span = tgt.x - src.x;
  const bump = (t: number) => {
    const c = Math.min(0.95, Math.max(0.05, t));
    return 2 * c * (1 - c);
  };
  let d = 34;
  for (const n of span ? row : []) {
    if ((n.x - src.x) / span <= 0 || (n.x - src.x) / span >= 1) continue; // pas entre les deux modules
    // La courbe est concave : son point le plus bas au-dessus du module est à l'un de ses bords.
    d = Math.max(d, CLEARANCE / Math.min(bump((n.x - n.half - src.x) / span), bump((n.x + n.half - src.x) / span)));
  }
  // Au-delà, l'arc empiéterait sur le couloir voisin : on accepte de passer derrière un module.
  return Math.round(Math.min(d, 120));
}

/** Chaque point de passage devient un court canal vertical, parcouru dans le sens de l'arête. */
export function channelPoints(route: Point[], down: boolean): Point[] {
  const dy = down ? CHANNEL : -CHANNEL;
  return route.flatMap((p) => [{ x: p.x, y: p.y - dy }, { x: p.x, y: p.y + dy }]);
}

function subLabel(m: ArchModule): string {
  const files = m.fileCount > 0 ? `${fmt(m.fileCount)} fich.` : '0 fich.';
  if (!CHANGED_STATUSES.has(m.status) && !m.additions && !m.deletions) return files;
  return `+${fmt(m.additions)} −${fmt(m.deletions)} · ${files}`;
}

export interface ModuleGraph {
  elements: ElementDefinition[];
  /** Hauteur du contenu à l'échelle 1 (pour dimensionner le canevas). */
  height: number;
}

/**
 * Éléments Cytoscape de la carte des modules. `layoutFrom` : architecture dont on reprend la disposition (le head pour
 * afficher la base aux mêmes places) ; ses modules et dépendances doivent contenir ceux de `arch`.
 */
export function moduleElements(arch: ArchitectureResult, visible: Set<string>, layoutFrom: ArchitectureResult = arch): ModuleGraph {
  const layerIds = new Set(arch.layers.map((l) => l.id));
  const sorted = (a: ArchitectureResult) => a.modules.filter((m) => visible.has(m.id)).sort((x, y) => x.name.localeCompare(y.name, 'fr') || (x.id < y.id ? -1 : 1));
  const mods = sorted(arch);
  const width = (m: ArchModule) => Math.round(Math.min(230, Math.max(124, textWidth(m.name, 7.4) + 36, textWidth(subLabel(m), 6.6) + 28)));
  const nodes = sorted(layoutFrom).map((m) => ({ id: m.id, lane: laneOf(m, layerIds), width: width(m) }));
  const widthOf = new Map(mods.map((m) => [m.id, width(m)]));
  const visibleEdges = (a: ArchitectureResult) => a.edges.filter((e) => visible.has(e.from) && visible.has(e.to));
  const edges = visibleEdges(arch);
  const order = [...new Set([...arch.layers].sort((a, b) => a.order - b.order).map((l) => l.id).concat([NONE_LANE, UNMAPPED_LANE]))];
  const { positions, lanes, halfWidth, routes } = laneLayout(nodes, visibleEdges(layoutFrom).map((e) => [e.from, e.to]), order);
  // Modules par rangée (même ordonnée) : obstacles des arcs entre modules d'une même rangée.
  const rows = new Map<number, { id: string; x: number; half: number }[]>();
  for (const n of nodes) {
    const { x, y } = positions.get(n.id)!;
    const row = rows.get(y);
    const item = { id: n.id, x, half: n.width / 2 };
    if (row) row.push(item);
    else rows.set(y, [item]);
  }

  const out: ElementDefinition[] = [];
  const left = -halfWidth - LABEL_COLUMN;
  const right = halfWidth + 28;
  lanes.forEach((band, i) => {
    const y = band.top + band.height / 2;
    out.push({ group: 'nodes', data: { id: `lane:${band.id}`, w: right - left, h: band.height }, position: { x: (left + right) / 2, y }, classes: `lane${i % 2 ? ' alt' : ''}`, selectable: false, grabbable: false });
    out.push({ group: 'nodes', data: { id: `lane-label:${band.id}`, label: laneName(arch, band.id) }, position: { x: left + 16, y }, classes: 'lane-label', selectable: false, grabbable: false });
  });
  for (const m of mods) {
    const { x, y } = positions.get(m.id)!;
    const w = widthOf.get(m.id)!;
    const id = moduleCyId(m.id);
    const tip = `${m.name} · ${STATUS_LABEL[m.status] ?? m.status}${m.critical ? ' · zone critique' : ''}`;
    out.push({ group: 'nodes', data: { id, label: m.name, w, tw: w - 18, tip }, position: { x, y }, classes: `module st-${m.status}${m.critical ? ' critical' : ''}` });
    out.push({ group: 'nodes', data: { id: `sub:${m.id}`, owner: id, label: subLabel(m) }, position: { x, y: y + 10 }, classes: 'sub', selectable: false, grabbable: false });
    if (m.critical) out.push({ group: 'nodes', data: { id: `crit:${m.id}`, owner: id }, position: { x: x + w / 2 - 4, y: y - 23 }, classes: 'crit', selectable: false, grabbable: false });
  }
  const cycles = cycleEdges(arch);
  const name = new Map(mods.map((m) => [m.id, m.name]));
  for (const e of edges) {
    const id = edgeCyId(e.from, e.to);
    const w = edgeWidth(e.weight);
    const [src, tgt] = [positions.get(e.from)!, positions.get(e.to)!];
    const route = routes.get(routeKey(e.from, e.to));
    const seg = route ? segmentStyle(src, tgt, channelPoints(route, tgt.y > src.y)) : undefined;
    const sameRow = src.y === tgt.y;
    const cpd = sameRow ? arcDistance(src, tgt, rows.get(src.y)!.filter((n) => n.id !== e.from && n.id !== e.to)) : undefined;
    const classes = [e.status, e.violation && e.status !== 'removed' ? 'violation' : '', cycles.has(id) ? 'cycle' : '', sameRow ? 'same-lane' : '', seg ? 'routed' : ''];
    out.push({
      group: 'edges',
      data: {
        id, source: moduleCyId(e.from), target: moduleCyId(e.to), w, vw: Math.max(w + 1.2, 3.6), label: edgeLabel(e), sw: seg?.weights, sd: seg?.distances, cpd,
        tip: `${name.get(e.from)} → ${name.get(e.to)} · ${edgeLabel(e)}${e.violation && e.status !== 'removed' ? tr(' · règle enfreinte', ' · rule broken') : ''}`,
      },
      classes: classes.filter(Boolean).join(' '),
    });
  }
  const last = lanes[lanes.length - 1];
  return { elements: out, height: last ? last.top + last.height : 0 };
}

const GENERIC = /^(index|page|route|layout|mod|__init__|main|types|utils)\.[^.]+$/;

/** Plus court suffixe de chemin unique parmi `paths` (« page.tsx » ambigu → « checkout/page.tsx »). */
export function shortLabels(paths: string[]): Map<string, string> {
  const parts = paths.map((p) => p.split('/'));
  const suffix = (i: number, k: number) => parts[i].slice(-k).join('/');
  const out = new Map<string, string>();
  parts.forEach((segs, i) => {
    let k = GENERIC.test(segs[segs.length - 1]) ? 2 : 1;
    while (k < segs.length && parts.some((_, j) => j !== i && suffix(j, k) === suffix(i, k))) k++;
    out.set(paths[i], suffix(i, Math.min(k, segs.length)));
  });
  return out;
}

export function fileElements(arch: ArchitectureResult, moduleName: (id: string) => string): ElementDefinition[] {
  const { nodes, edges } = arch.fileGraph;
  const labels = shortLabels(nodes.map((n) => n.id));
  const out: ElementDefinition[] = [];
  for (const mod of [...new Set(nodes.map((n) => n.module))].sort()) {
    out.push({ group: 'nodes', data: { id: `g:${mod}`, label: moduleName(mod) }, classes: 'group', selectable: false, grabbable: false });
  }
  for (const n of nodes) {
    const label = labels.get(n.id)!;
    out.push({
      group: 'nodes',
      data: { id: fileCyId(n.id), parent: `g:${n.module}`, label, w: Math.round(Math.max(70, textWidth(label, 6.8) + 22)), tip: `${n.id} — ${tr("ouvrir dans l'onglet Fichiers", 'open in the Files tab')}` },
      classes: `file st-${n.status}${n.change ? ` ch-${n.change}` : ''}`,
    });
  }
  // Import ajouté entre deux modules dont la dépendance enfreint une règle : même marquage que la vue Modules.
  const moduleOfFile = new Map(nodes.map((n) => [n.id, n.module]));
  const forbidden = new Set(arch.edges.filter((e) => e.violation && e.status !== 'removed').map((e) => edgeCyId(e.from, e.to)));
  for (const e of edges) {
    const violation = e.status === 'added' && forbidden.has(edgeCyId(moduleOfFile.get(e.from) ?? '', moduleOfFile.get(e.to) ?? ''));
    out.push({
      group: 'edges',
      data: { id: `fe:${JSON.stringify([e.from, e.to])}`, source: fileCyId(e.from), target: fileCyId(e.to), w: 1.3, vw: 3, label: '' },
      classes: `${e.status}${violation ? ' violation' : ''}`,
    });
  }
  return out;
}
