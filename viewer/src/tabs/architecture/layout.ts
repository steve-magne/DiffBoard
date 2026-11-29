// Disposition « en couloirs » du graphe de modules : une bande horizontale par couche de la
// cartographie (de haut en bas dans l'ordre déclaré), modules ordonnés dans chaque bande par une
// heuristique barycentrique déterministe pour limiter les croisements. Les arêtes qui sautent des
// couloirs passent par des nœuds virtuels (méthode de Sugiyama) : elles contournent les modules au
// lieu de les traverser. Fonction pure (testée).

export interface LaneNode {
  id: string;
  lane: string;
  width: number;
}

export interface LaneBand {
  id: string;
  top: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface LaneLayoutResult {
  positions: Map<string, Point>;
  lanes: LaneBand[];
  /** Demi-largeur de la rangée la plus large (le contenu est centré sur x = 0). */
  halfWidth: number;
  /** Points de passage des arêtes qui sautent au moins un couloir, clé `routeKey(from, to)`, dans le sens from → to. */
  routes: Map<string, Point[]>;
}

export interface LaneOptions {
  maxPerRow?: number;
  gapX?: number;
  rowHeight?: number;
  padY?: number;
  laneGap?: number;
  passes?: number;
}

export const routeKey = (from: string, to: string) => `${from}\u0000${to}`;

const DUMMY_WIDTH = 10;

export function laneLayout(nodes: LaneNode[], edges: [string, string][], laneOrder: string[], opts: LaneOptions = {}): LaneLayoutResult {
  const { maxPerRow = 8, gapX = 36, rowHeight = 76, padY = 10, laneGap = 0, passes = 8 } = opts;
  const width = new Map(nodes.map((n) => [n.id, n.width]));

  // Couloirs non vides, dans l'ordre demandé puis les couloirs inconnus (triés).
  const byLane = new Map<string, string[]>();
  for (const n of nodes) {
    const list = byLane.get(n.lane);
    if (list) list.push(n.id);
    else byLane.set(n.lane, [n.id]);
  }
  const extra = [...byLane.keys()].filter((l) => !laneOrder.includes(l)).sort();
  const lanes = [...laneOrder.filter((l) => byLane.has(l)), ...extra];
  const order = lanes.map((l) => [...byLane.get(l)!]);
  const laneOf = new Map(nodes.map((n) => [n.id, lanes.indexOf(n.lane)]));

  // Arêtes entre couloirs distincts, dédoublonnées et triées (déterminisme).
  const crossLane = [...new Map(edges.filter(([a, b]) => a !== b && laneOf.has(a) && laneOf.has(b) && laneOf.get(a) !== laneOf.get(b)).map((e) => [routeKey(...e), e])).values()]
    .sort(([a1, b1], [a2, b2]) => (a1 + '\u0000' + b1 < a2 + '\u0000' + b2 ? -1 : 1));

  // Nœuds virtuels dans les couloirs intermédiaires des arêtes longues.
  // ponytail: au-delà d'un certain volume, les couloirs deviendraient illisiblement larges : on
  // renonce au routage (arêtes droites). Piste : regrouper les arêtes parallèles dans un même canal.
  const longCount = crossLane.reduce((n, [a, b]) => n + Math.max(0, Math.abs(laneOf.get(a)! - laneOf.get(b)!) - 1), 0);
  const routed = longCount <= Math.max(60, nodes.length * 2);
  const dummy = new Set<string>();
  const chains = new Map<string, string[]>(); // arête → nœuds virtuels du couloir haut vers le bas
  const segments: [string, string][] = [];
  for (const [a, b] of crossLane) {
    const [u, v] = laneOf.get(a)! < laneOf.get(b)! ? [a, b] : [b, a];
    const [lu, lv] = [laneOf.get(u)!, laneOf.get(v)!];
    if (!routed || lv - lu < 2) {
      segments.push([u, v]);
      continue;
    }
    const chain: string[] = [];
    for (let l = lu + 1; l < lv; l++) {
      const id = `\u0000${a}\u0000${b}\u0000${l}`;
      dummy.add(id);
      width.set(id, DUMMY_WIDTH);
      laneOf.set(id, l);
      order[l].push(id);
      chain.push(id);
    }
    chains.set(routeKey(a, b), chain);
    const path = [u, ...chain, v];
    for (let i = 0; i < path.length - 1; i++) segments.push([path[i], path[i + 1]]);
  }

  // Voisins (graphe non orienté) et segments regroupés par paire de couloirs.
  const nb = new Map<string, string[]>([...laneOf.keys()].map((id) => [id, []]));
  const buckets = new Map<string, [string, string][]>();
  for (const [u, v] of segments) {
    nb.get(u)!.push(v);
    nb.get(v)!.push(u);
    const k = `${laneOf.get(u)}:${laneOf.get(v)}`;
    const list = buckets.get(k);
    if (list) list.push([u, v]);
    else buckets.set(k, [[u, v]]);
  }

  // Position normalisée 0..1 dans le couloir : comparable entre couloirs de tailles différentes.
  const pos = new Map<string, number>();
  const place = (list: string[]) => list.forEach((id, i) => pos.set(id, list.length > 1 ? i / (list.length - 1) : 0.5));
  order.forEach(place);

  // ponytail: croisements comptés entre segments d'une même paire de couloirs, sans tenir compte du
  // repli en rangées ; suffisant pour départager les passes.
  const crossings = () => {
    let n = 0;
    for (const list of buckets.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const [a1, b1] = list[i];
          const [a2, b2] = list[j];
          if ((pos.get(a1)! - pos.get(a2)!) * (pos.get(b1)! - pos.get(b2)!) < 0) n++;
        }
      }
    }
    return n;
  };

  let best = order.map((l) => [...l]);
  let bestScore = crossings();
  for (let p = 0; p < passes && bestScore > 0; p++) {
    const sweep = p % 2 === 0 ? order.map((_, i) => i) : order.map((_, i) => order.length - 1 - i);
    for (const li of sweep) {
      const list = order[li];
      const bary = new Map(list.map((id) => {
        const ns = nb.get(id)!;
        return [id, ns.length ? ns.reduce((s, x) => s + pos.get(x)!, 0) / ns.length : pos.get(id)!];
      }));
      // Tri stable : à barycentre égal, l'ordre courant est conservé.
      const sorted = list.map((id, i) => ({ id, i })).sort((a, b) => bary.get(a.id)! - bary.get(b.id)! || a.i - b.i).map((x) => x.id);
      order[li] = sorted;
      place(sorted);
    }
    const score = crossings();
    if (score < bestScore) {
      bestScore = score;
      best = order.map((l) => [...l]);
    }
  }
  best.forEach(place);

  // Rangées équilibrées (en nombre de vrais nœuds) dans chaque couloir, centrées sur x = 0.
  const at = new Map<string, Point>();
  const bands: LaneBand[] = [];
  let top = 0;
  let halfWidth = 0;
  const gap = (a: string, b: string) => (dummy.has(a) || dummy.has(b) ? gapX / 2 : gapX);
  best.forEach((list, li) => {
    const real = list.filter((id) => !dummy.has(id)).length;
    const rowCount = Math.max(1, Math.ceil(real / maxPerRow));
    const perRow = Math.max(1, Math.ceil(real / rowCount));
    const rows: string[][] = [[]];
    let count = 0;
    for (const id of list) {
      if (!dummy.has(id) && count === perRow) {
        rows.push([]);
        count = 0;
      }
      rows[rows.length - 1].push(id);
      if (!dummy.has(id)) count++;
    }
    rows.forEach((row, r) => {
      const total = row.reduce((s, id, i) => s + width.get(id)! + (i ? gap(row[i - 1], id) : 0), 0);
      halfWidth = Math.max(halfWidth, total / 2);
      let x = -total / 2;
      row.forEach((id, i) => {
        if (i) x += gap(row[i - 1], id);
        const w = width.get(id)!;
        at.set(id, { x: x + w / 2, y: top + padY + r * rowHeight + rowHeight / 2 });
        x += w;
      });
    });
    const height = padY * 2 + rows.length * rowHeight;
    bands.push({ id: lanes[li], top, height });
    top += height + laneGap;
  });

  const positions = new Map([...at].filter(([id]) => !dummy.has(id)));
  const routes = new Map<string, Point[]>();
  for (const [k, chain] of chains) {
    const [a] = k.split('\u0000');
    const pts = chain.map((id) => at.get(id)!);
    // Les nœuds virtuels sont rangés du haut vers le bas : on remet le chemin dans le sens de l'arête.
    routes.set(k, laneOf.get(a)! < laneOf.get(chain[0])! ? pts : pts.reverse());
  }
  return { positions, lanes: bands, halfWidth, routes };
}

/**
 * Convertit des points de passage absolus en `segment-weights` / `segment-distances` Cytoscape
 * (`edge-distances: node-position`) : poids le long de source → cible, distance sur la normale (−uy, ux).
 */
export function segmentStyle(source: Point, target: Point, points: Point[]): { weights: number[]; distances: number[] } {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const l2 = dx * dx + dy * dy || 1;
  const l = Math.sqrt(l2);
  const round = (n: number, k: number) => Math.round(n * k) / k;
  return {
    weights: points.map((p) => round(((p.x - source.x) * dx + (p.y - source.y) * dy) / l2, 1e5)),
    distances: points.map((p) => round(((p.x - source.x) * -dy + (p.y - source.y) * dx) / l, 100)),
  };
}
