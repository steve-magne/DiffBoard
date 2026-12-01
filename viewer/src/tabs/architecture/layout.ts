// “Lane” layout of the module graph: one horizontal band per layer of the map (top to bottom in declared
// order), modules ordered within each band by a deterministic barycentric heuristic to limit crossings.
// Edges skipping lanes go through virtual nodes (Sugiyama method): they go around modules instead of
// crossing them.
// Pure function (tested).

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
  /** Half width of the widest row (content is centered on x = 0). */
  halfWidth: number;
  /** Waypoints of edges skipping at least one lane, key `routeKey(from, to)`, in the from → to direction. */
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

  // Non-empty lanes, in the requested order then unknown lanes (sorted).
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

  // Edges between distinct lanes, deduplicated and sorted (determinism).
  const crossLane = [...new Map(edges.filter(([a, b]) => a !== b && laneOf.has(a) && laneOf.has(b) && laneOf.get(a) !== laneOf.get(b)).map((e) => [routeKey(...e), e])).values()]
    .sort(([a1, b1], [a2, b2]) => (a1 + '\u0000' + b1 < a2 + '\u0000' + b2 ? -1 : 1));

  // Virtual nodes in the intermediate lanes of long edges.
  // ponytail: beyond a certain volume, lanes would become unreadably wide: routing is
  // abandoned (straight edges). Upgrade path: group parallel edges into a single channel.
  const longCount = crossLane.reduce((n, [a, b]) => n + Math.max(0, Math.abs(laneOf.get(a)! - laneOf.get(b)!) - 1), 0);
  const routed = longCount <= Math.max(60, nodes.length * 2);
  const dummy = new Set<string>();
  const chains = new Map<string, string[]>(); // edge → virtual nodes of the lane, top to bottom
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

  // Neighbors (undirected graph) and segments grouped by pair of lanes.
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

  // Normalized 0..1 position in the lane: comparable between lanes of different sizes.
  const pos = new Map<string, number>();
  const place = (list: string[]) => list.forEach((id, i) => pos.set(id, list.length > 1 ? i / (list.length - 1) : 0.5));
  order.forEach(place);

  // ponytail: crossings counted between segments of the same pair of lanes, ignoring the folding
  // into rows; enough to tell the passes apart.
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
      // Stable sort: with an equal barycenter, the current order is kept.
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

  // Balanced rows (in number of real nodes) in each lane, centered on x = 0.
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
    // Virtual nodes are ordered top to bottom: put the path back in the edge direction.
    routes.set(k, laneOf.get(a)! < laneOf.get(chain[0])! ? pts : pts.reverse());
  }
  return { positions, lanes: bands, halfWidth, routes };
}

/**
  * Converts absolute waypoints into Cytoscape `segment-weights` / `segment-distances`
  * (`edge-distances: node-position`): weight along source → target, distance on the normal (−uy, ux).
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
