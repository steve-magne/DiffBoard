// Treemap « squarified » (Bruls, Huizing & van Wijk, 2000) : déterministe, sans dépendance.
import type { FileChange, Finding } from '../../../../src/types/index.js';
import { changedLines, isSkim, maxSeverity } from '../files/model';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Placed<T> = Rect & { item: T };

interface Node<T> {
  item: T;
  area: number;
}

/** Pire rapport d'aspect d'une rangée posée le long d'un côté de longueur `side`. */
function worst<T>(row: Node<T>[], side: number): number {
  let sum = 0;
  let max = 0;
  let min = Infinity;
  for (const n of row) {
    sum += n.area;
    if (n.area > max) max = n.area;
    if (n.area < min) min = n.area;
  }
  const s2 = sum * sum;
  const side2 = side * side;
  return Math.max((side2 * max) / s2, s2 / (side2 * min));
}

/** Pose la rangée le long du plus petit côté de `box` et renvoie l'espace restant. */
function layoutRow<T>(row: Node<T>[], box: Rect, out: Placed<T>[]): Rect {
  const sum = row.reduce((n, r) => n + r.area, 0);
  if (box.w >= box.h) {
    const colW = box.h ? sum / box.h : 0;
    let y = box.y;
    for (const n of row) {
      const h = colW ? n.area / colW : 0;
      out.push({ item: n.item, x: box.x, y, w: colW, h });
      y += h;
    }
    return { x: box.x + colW, y: box.y, w: Math.max(0, box.w - colW), h: box.h };
  }
  const rowH = box.w ? sum / box.w : 0;
  let x = box.x;
  for (const n of row) {
    const w = rowH ? n.area / rowH : 0;
    out.push({ item: n.item, x, y: box.y, w, h: rowH });
    x += w;
  }
  return { x: box.x, y: box.y + rowH, w: box.w, h: Math.max(0, box.h - rowH) };
}

/**
 * Découpe `box` en rectangles d'aire proportionnelle à `value`. Les valeurs nulles, négatives ou non finies sont
 * ignorées ; le tri (valeur décroissante) est stable, donc l'ordre d'entrée départage les égalités.
 */
export function squarify<T extends { value: number }>(items: readonly T[], box: Rect): Placed<T>[] {
  const valid = items.filter((it) => Number.isFinite(it.value) && it.value > 0);
  const total = valid.reduce((n, it) => n + it.value, 0);
  if (!total || !(box.w > 0) || !(box.h > 0)) return [];
  const scale = (box.w * box.h) / total;
  const nodes = [...valid].sort((a, b) => b.value - a.value).map((item) => ({ item, area: item.value * scale }));

  const out: Placed<T>[] = [];
  let rest: Rect = { ...box };
  let row: Node<T>[] = [];
  for (let i = 0; i < nodes.length; ) {
    const side = Math.min(rest.w, rest.h);
    const candidate = [...row, nodes[i]];
    if (!row.length || worst(candidate, side) <= worst(row, side)) {
      row = candidate;
      i++;
    } else {
      rest = layoutRow(row, rest, out);
      row = [];
    }
  }
  if (row.length) layoutRow(row, rest, out);
  return out;
}

// ───────────── Tuiles par module ─────────────

export type TileTone = 'critical' | 'warning' | 'added' | 'modified' | 'deleted' | 'skim';

export interface ModuleTile {
  id: string;
  label: string;
  value: number;
  /** Lignes modifiées réelles (la valeur peut être arrondie à 1 pour rester visible). */
  lines: number;
  files: number;
  tone: TileTone;
  findings: number;
}

/**
 * Une tuile par module touché. Mode `review` : seules les lignes à relire comptent (les lockfiles et fichiers générés
 * ne gonflent pas la carte) ; mode `all` : tout le diff, y compris les renommages purs (valeur minimale 1).
 * Couleur : sévérité max (critique/attention) des constats du module, sinon nature du changement.
 */
export function moduleTiles(
  files: readonly FileChange[],
  byFile: Map<string, Finding[]>,
  moduleName: (id: string) => string,
  mode: 'review' | 'all',
): ModuleTile[] {
  const modules = new Map<string, FileChange[]>();
  for (const f of files) {
    const list = modules.get(f.module);
    if (list) list.push(f);
    else modules.set(f.module, [f]);
  }
  const tiles: ModuleTile[] = [];
  for (const [id, all] of modules) {
    const counted = mode === 'review' ? all.filter((f) => !isSkim(f)) : all;
    const lines = counted.reduce((n, f) => n + changedLines(f), 0);
    if (mode === 'review' && !lines) continue;
    const findings = all.flatMap((f) => byFile.get(f.path) ?? []);
    const sev = maxSeverity(findings);
    let tone: TileTone;
    if (sev === 'critical' || sev === 'warning') tone = sev;
    else if (all.every(isSkim)) tone = 'skim';
    else if (all.every((f) => f.status === 'added')) tone = 'added';
    else if (all.every((f) => f.status === 'deleted')) tone = 'deleted';
    else tone = 'modified';
    tiles.push({ id, label: moduleName(id), value: Math.max(1, lines), lines, files: counted.length, tone, findings: findings.length });
  }
  return tiles.sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
}

/** Tronque un libellé au nombre de caractères qui tiennent dans `width` px (approximation 7 px par caractère). */
export function fitLabel(label: string, width: number, charWidth = 7): string {
  const max = Math.floor(width / charWidth);
  if (max < 3) return '';
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`;
}
