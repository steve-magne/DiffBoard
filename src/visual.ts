import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { Region } from './types/index.js';

// Diff visuel déterministe entre deux captures PNG (pixelmatch) et extraction des zones changées.

export interface VisualDiff {
  /** Dimensions communes (max des deux images : la plus petite est complétée en blanc). */
  width: number;
  height: number;
  diffPixels: number;
  /** Ratio de pixels différents (0..1). */
  mismatch: number;
  regions: Region[];
  /** Image de différences (original estompé, pixels différents en bleu). */
  diffPng: Buffer;
}

export interface CompareOptions {
  /** Seuil pixelmatch (0..1) : sensibilité par pixel. */
  threshold: number;
  /** Taille des cellules de la grille de regroupement (px). */
  cell?: number;
  /** Nombre maximal de zones retournées. */
  maxRegions?: number;
  /** Marge ajoutée autour de chaque zone (px). */
  margin?: number;
}

// Bleu de révision (--rev-img du viewer) : une différence n'est pas une erreur.
const DIFF_COLOR: [number, number, number] = [29, 116, 216];

/** Copie l'image dans un canevas blanc opaque de taille `width` × `height`. */
function pad(img: PNG, width: number, height: number): Buffer {
  if (img.width === width && img.height === height) return img.data;
  const out = Buffer.alloc(width * height * 4, 255);
  const row = img.width * 4;
  for (let y = 0; y < img.height; y++) img.data.copy(out, y * width * 4, y * row, y * row + row);
  return out;
}

export function compareImages(a: Buffer, b: Buffer, opts: CompareOptions): VisualDiff {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  const width = Math.max(pa.width, pb.width);
  const height = Math.max(pa.height, pb.height);
  const out = new PNG({ width, height });
  const diffPixels = pixelmatch(pad(pa, width, height), pad(pb, width, height), out.data, width, height, {
    threshold: opts.threshold,
    alpha: 0.15,
    diffColor: DIFF_COLOR,
    diffColorAlt: DIFF_COLOR,
  });

  // Les pixels différents sont exactement DIFF_COLOR ; le fond estompé est gris (r = g = b), l'anticrénelage jaune.
  const mask = new Uint8Array(width * height);
  if (diffPixels) {
    const d = out.data;
    for (let i = 0, p = 0; i < mask.length; i++, p += 4) if (d[p] === DIFF_COLOR[0] && d[p + 1] === DIFF_COLOR[1] && d[p + 2] === DIFF_COLOR[2]) mask[i] = 1;
  }
  return {
    width,
    height,
    diffPixels,
    mismatch: width * height ? diffPixels / (width * height) : 0,
    regions: diffPixels ? findRegions(mask, width, height, opts) : [],
    diffPng: PNG.sync.write(out),
  };
}

/**
 * Rectangles englobants des zones de différence : grille de cellules, composantes connexes sur la grille
 * dilatée (les zones proches fusionnent), puis fusion des rectangles qui se chevauchent.
 * La dilatation double jusqu'à obtenir au plus `maxRegions` zones.
 */
export function findRegions(mask: Uint8Array, width: number, height: number, opts: Omit<CompareOptions, 'threshold'> = {}): Region[] {
  const cell = opts.cell ?? 16;
  const max = opts.maxRegions ?? 20;
  const margin = opts.margin ?? 4;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const marked = new Uint8Array(cols * rows);
  for (let y = 0; y < height; y++) {
    const base = y * width;
    const cy = ((y / cell) | 0) * cols;
    for (let x = 0; x < width; x++) if (mask[base + x]) marked[cy + ((x / cell) | 0)] = 1;
  }

  let rects: Region[] = [];
  for (let k = 1; ; k *= 2) {
    rects = components(marked, cols, rows, k);
    if (rects.length <= max || k > Math.max(cols, rows)) break;
  }
  rects = mergeOverlapping(
    rects.map((r) => {
      const x = Math.max(0, r.x * cell - margin);
      const y = Math.max(0, r.y * cell - margin);
      return { x, y, w: Math.min(width, (r.x + r.w) * cell + margin) - x, h: Math.min(height, (r.y + r.h) * cell + margin) - y };
    }),
  );
  return rects.sort((a, b) => a.y - b.y || a.x - b.x).slice(0, max);
}

/** Composantes 8-connexes des cellules marquées, après dilatation de `k` cellules (rectangles en cellules). */
function components(marked: Uint8Array, cols: number, rows: number, k: number): Region[] {
  const dilated = dilate(marked, cols, rows, k);
  const label = new Int32Array(cols * rows).fill(-1);
  const rects: Region[] = [];
  const queue: number[] = [];
  for (let start = 0; start < marked.length; start++) {
    if (!dilated[start] || label[start] >= 0) continue;
    const id = rects.length;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    label[start] = id;
    queue.length = 0;
    queue.push(start);
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      const cx = c % cols;
      const cy = (c / cols) | 0;
      // Le rectangle n'englobe que les cellules réellement différentes (pas la dilatation).
      if (marked[c]) {
        if (cx < x0) x0 = cx;
        if (cy < y0) y0 = cy;
        if (cx > x1) x1 = cx;
        if (cy > y1) y1 = cy;
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (dilated[n] && label[n] < 0) {
            label[n] = id;
            queue.push(n);
          }
        }
      }
    }
    rects.push(x1 >= 0 ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : { x: 0, y: 0, w: 0, h: 0 });
  }
  return rects.filter((r) => r.w > 0);
}

/** Dilatation séparable (ligne puis colonne) d'un rayon de `k` cellules. */
function dilate(src: Uint8Array, cols: number, rows: number, k: number): Uint8Array {
  const tmp = new Uint8Array(src.length);
  for (let y = 0; y < rows; y++) {
    let last = -Infinity;
    for (let x = 0; x < cols; x++) if (src[y * cols + x]) last = x; else if (x - last <= k) tmp[y * cols + x] = 1;
    last = Infinity;
    for (let x = cols - 1; x >= 0; x--) {
      if (src[y * cols + x]) {
        tmp[y * cols + x] = 1;
        last = x;
      } else if (last - x <= k) tmp[y * cols + x] = 1;
    }
  }
  const out = new Uint8Array(src.length);
  for (let x = 0; x < cols; x++) {
    let last = -Infinity;
    for (let y = 0; y < rows; y++) if (tmp[y * cols + x]) last = y; else if (y - last <= k) out[y * cols + x] = 1;
    last = Infinity;
    for (let y = rows - 1; y >= 0; y--) {
      if (tmp[y * cols + x]) {
        out[y * cols + x] = 1;
        last = y;
      } else if (last - y <= k) out[y * cols + x] = 1;
    }
  }
  return out;
}

function mergeOverlapping(rects: Region[]): Region[] {
  const out = [...rects];
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        if (a.x > b.x + b.w || b.x > a.x + a.w || a.y > b.y + b.h || b.y > a.y + a.h) continue;
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        out[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        out.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return out;
}
