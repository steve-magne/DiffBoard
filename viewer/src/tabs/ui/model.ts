import type { Region, Screenshot, UiRoute } from '../../../../src/types/index.js';
import { tr } from '../../../../src/i18n.js';

// Logique pure de l'onglet « Interface » (testable sans navigateur).

export type RouteFilter = 'all' | 'changed' | 'impacted' | 'deleted';

export const ROUTE_FILTERS: { id: RouteFilter; label: string; test: (r: UiRoute) => boolean }[] = [
  { id: 'all', label: tr('Toutes', 'All'), test: () => true },
  { id: 'changed', label: tr('Modifiées', 'Changed'), test: (r) => r.status === 'modified' || r.status === 'added' },
  { id: 'impacted', label: tr('Impactées', 'Impacted'), test: (r) => r.status === 'impacted' },
  { id: 'deleted', label: tr('Supprimées', 'Deleted'), test: (r) => r.status === 'deleted' },
];

export interface TreeRow {
  /** Chemin complet du nœud (`/products/[id]`). */
  path: string;
  /** Dernier segment affiché (`/[id]`). */
  label: string;
  depth: number;
  /** Application du monorepo (`apps/admin`) à laquelle appartient la ligne, absente hors monorepo. */
  app?: string;
  /** Absent pour un dossier intermédiaire qui n'est pas lui-même une page touchée. */
  route?: UiRoute;
}

interface Node {
  path: string;
  route?: UiRoute;
  children: Map<string, Node>;
}

/** Clé de liste d'une ligne : une page est identifiée par (app, route), deux applications pouvant servir la même URL. */
export const treeRowKey = (row: TreeRow) => `${row.app ?? ''}|${row.path}`;

/**
 * Arbre des pages : un nœud par segment d'URL, dossiers intermédiaires conservés pour la lisibilité.
 * Monorepo : un arbre par application, dans l'ordre des dossiers (tri par unités de code, indépendant de la locale).
 * ponytail: pas de fusion des chaînes de dossiers vides (`/a/b/c`) ; à ajouter si les arbres deviennent profonds.
 */
export function routeTree(routes: UiRoute[]): TreeRow[] {
  const apps = [...new Set(routes.map((r) => r.app ?? ''))].sort();
  return apps.flatMap((app) => appTree(routes.filter((r) => (r.app ?? '') === app), app || undefined));
}

function appTree(routes: UiRoute[], app: string | undefined): TreeRow[] {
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
      rows.push({ path: child.path, label: `/${key}`, depth, app, route: child.route });
      walk(child, depth + 1);
    }
  };
  if (root.route) {
    rows.push({ path: '/', label: '/', depth: 0, app, route: root.route });
    walk(root, 1);
  } else walk(root, 0);
  return rows;
}

/** Pourcentage de pixels différents, lisible même pour de très petites valeurs. */
export function fmtMismatch(ratio: number): string {
  const unit = tr(' %', '%');
  if (ratio <= 0) return `0${unit}`;
  const p = ratio * 100;
  if (p < 0.01) return `< ${tr('0,01', '0.01')}${unit}`;
  return `${p.toLocaleString(tr('fr-FR', 'en-US'), { maximumFractionDigits: p < 10 ? 2 : 1 })}${unit}`;
}

const KEYWORDS = /^(?:inherit|initial|unset|revert(?:-layer)?|currentcolor|none|auto)$/i;
const COLOR_RE = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\([\w\s.,%/+#()-]*\))$/i;

/** Une seule fonction : la parenthèse ouvrante ne se referme qu'au dernier caractère (`rgb(0 0 0) url(…)` est refusé). */
function singleCall(v: string): boolean {
  let depth = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '(') depth++;
    else if (v[i] === ')' && --depth === 0 && i !== v.length - 1) return false;
  }
  return depth === 0;
}

/**
 * Fonctions admises dans une pastille : couleurs et calculs (nom vide = simples parenthèses). Les fonctions de substitution
 * (`var()`, `env()`, `attr()`, `if()`, `--fn()`…) passent CSS.supports sans être validées, et leur repli peut contenir `url()` :
 * elles sont refusées, comme toute fonction inconnue. Le nom va jusqu'au séparateur précédent (`--é(` compte en entier).
 */
const COLOR_FN = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|calc|min|max|clamp)?$/i;
const onlyColorFns = (v: string) => [...v.matchAll(/([^\s(),/*+]*)\(/g)].every((m) => COLOR_FN.test(m[1]));

/**
 * La valeur d'une variable est-elle une couleur affichable en pastille ?
 * La valeur vient de la PR : seule une `<color>` valide, sans substitution (donc sans `url()` possible), est acceptée.
 */
export function isColor(value: string | undefined): value is string {
  if (!value) return false;
  const v = value.trim();
  // `\` : un échappement CSS (`\65 nv(` = `env(`) masquerait le nom de la fonction ; `$`, `@` : SCSS / LESS.
  if (!v || KEYWORDS.test(v) || /[\\$@]/.test(v) || !onlyColorFns(v)) return false;
  // Le navigateur fait foi (couleurs nommées comprises) ; sans CSS.supports (tests Node), motif strict.
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') return CSS.supports('color', v);
  return COLOR_RE.test(v) && singleCall(v);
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
