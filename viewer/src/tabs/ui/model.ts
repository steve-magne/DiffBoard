import type { Region, Screenshot, UiRoute } from '../../../../src/types/index.js';

// Logique pure de l'onglet « Interface » (testable sans navigateur).

export type RouteFilter = 'all' | 'changed' | 'impacted' | 'deleted';

export const ROUTE_FILTERS: { id: RouteFilter; label: string; test: (r: UiRoute) => boolean }[] = [
  { id: 'all', label: 'Toutes', test: () => true },
  { id: 'changed', label: 'Modifiées', test: (r) => r.status === 'modified' || r.status === 'added' },
  { id: 'impacted', label: 'Impactées', test: (r) => r.status === 'impacted' },
  { id: 'deleted', label: 'Supprimées', test: (r) => r.status === 'deleted' },
];

export interface TreeRow {
  /** Chemin complet du nœud (`/products/[id]`). */
  path: string;
  /** Dernier segment affiché (`/[id]`). */
  label: string;
  depth: number;
  /** Absent pour un dossier intermédiaire qui n'est pas lui-même une page touchée. */
  route?: UiRoute;
}

interface Node {
  path: string;
  route?: UiRoute;
  children: Map<string, Node>;
}

/**
 * Arbre des pages : un nœud par segment d'URL, dossiers intermédiaires conservés pour la lisibilité.
 * ponytail: pas de fusion des chaînes de dossiers vides (`/a/b/c`) ; à ajouter si les arbres deviennent profonds.
 */
export function routeTree(routes: UiRoute[]): TreeRow[] {
  const root: Node = { path: '/', children: new Map() };
  for (const r of routes) {
    let node = root;
    for (const seg of r.route.split('/').filter(Boolean)) {
      let child = node.children.get(seg);
      if (!child) node.children.set(seg, (child = { path: `${node.path === '/' ? '' : node.path}/${seg}`, children: new Map() }));
      node = child;
    }
    node.route ??= r;
  }
  const rows: TreeRow[] = [];
  const walk = (node: Node, depth: number) => {
    for (const key of [...node.children.keys()].sort((a, b) => a.localeCompare(b))) {
      const child = node.children.get(key)!;
      rows.push({ path: child.path, label: `/${key}`, depth, route: child.route });
      walk(child, depth + 1);
    }
  };
  if (root.route) {
    rows.push({ path: '/', label: '/', depth: 0, route: root.route });
    walk(root, 1);
  } else walk(root, 0);
  return rows;
}

/** Pourcentage de pixels différents, lisible même pour de très petites valeurs. */
export function fmtMismatch(ratio: number): string {
  if (ratio <= 0) return '0 %';
  const p = ratio * 100;
  if (p < 0.01) return '< 0,01 %';
  return `${p.toLocaleString('fr-FR', { maximumFractionDigits: p < 10 ? 2 : 1 })} %`;
}

const KEYWORDS = /^(?:inherit|initial|unset|revert(?:-layer)?|currentcolor|none|auto)$/i;
const COLOR_RE = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(.*\))$/i;

/** La valeur d'une variable est-elle une couleur affichable en pastille ? */
export function isColor(value: string | undefined): value is string {
  if (!value) return false;
  const v = value.trim();
  if (!v || KEYWORDS.test(v) || /var\(|\$|@/.test(v)) return false;
  if (COLOR_RE.test(v)) return true;
  // Couleurs nommées (`rebeccapurple`…) : le navigateur fait foi.
  return /^[a-z]+$/i.test(v) && typeof CSS !== 'undefined' && CSS.supports('color', v);
}

/**
 * La route capturée (`/products/1`) correspond-elle au motif de route (`/products/[id]`, `/users/:id`, `/blog/[...slug]`) ?
 * ponytail: un `[[...opt]]` optionnel exige au moins le « / » qui le précède ; suffisant pour retrouver une capture.
 */
export function routeMatches(pattern: string, route: string): boolean {
  const norm = (s: string) => s.replace(/\/+$/, '') || '/';
  if (norm(pattern) === norm(route)) return true;
  const parts = norm(pattern)
    .split('/')
    .map((seg) =>
      /^\[{1,2}\.\.\./.test(seg) || seg === '*'
        ? '.*'
        : seg.replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/\[[^\]/]+\]|:[A-Za-z_$][\w$]*(?:\\\?)?/g, '[^/]+'),
    );
  try {
    return new RegExp(`^${parts.join('/')}$`).test(norm(route));
  } catch {
    return false; // motif inattendu (crochet orphelin…)
  }
}

/** Proportion (largeur / hauteur) des vignettes d'un viewport : celle de la capture la plus large, bornée entre 3:4 et 16:9. */
export function thumbAspect(shots: Pick<Screenshot, 'width' | 'height'>[]): number {
  const ratios = shots.filter((s) => s.width > 0 && s.height > 0).map((s) => s.width / s.height);
  return ratios.length ? Math.min(16 / 9, Math.max(3 / 4, ...ratios)) : 4 / 3;
}

/**
 * Décalage vertical (en % de la hauteur de l'image) pour qu'une vignette de proportion `aspect` (largeur / hauteur)
 * montre la première zone changée plutôt que le haut d'une page très longue.
 */
export function thumbOffset(shot: Pick<Screenshot, 'width' | 'height' | 'regions'>, aspect: number): number {
  if (!shot.width || !shot.height || !shot.regions.length) return 0;
  const visible = shot.width / aspect / shot.height; // part de la hauteur visible dans la vignette
  if (visible >= 1) return 0;
  const top = Math.min(...shot.regions.map((r) => r.y)) / shot.height;
  return Math.max(0, Math.min(top - visible * 0.15, 1 - visible)) * 100;
}

/** Position d'une zone en pourcentages de l'image (pour un calque absolu). */
export function regionStyle(r: Region, width: number, height: number) {
  return {
    left: `${(r.x / width) * 100}%`,
    top: `${(r.y / height) * 100}%`,
    width: `${(r.w / width) * 100}%`,
    height: `${(r.h / height) * 100}%`,
  };
}

/** Zoom maximal : au-delà, une capture à l'échelle 1 devient floue et la zone perd son contexte. */
const MAX_ZOOM = 3;

/** Facteur de zoom pour cadrer une zone dans une scène de `stageW` × `stageH` pixels. */
export function zoomFor(r: Region, stageW: number, stageH: number, fit: number): number {
  const z = Math.min((stageW - 96) / Math.max(r.w, 1), (stageH - 96) / Math.max(r.h, 1));
  return Math.max(fit, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));
}

export const viewportsOf = (shots: Screenshot[]) => [...new Set(shots.map((s) => s.viewport))].sort((a, b) => a.localeCompare(b));

export const isDifferent = (s: Screenshot) => s.status !== 'unchanged';
