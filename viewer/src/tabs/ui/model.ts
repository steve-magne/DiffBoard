import type { Region, Screenshot, UiRoute } from '../../../../src/types/index.js';
import { tr } from '../../../../src/i18n.js';

// Pure logic of the “UI” tab (testable without a browser).

export type RouteFilter = 'all' | 'changed' | 'impacted' | 'deleted';

export const ROUTE_FILTERS: { id: RouteFilter; label: string; test: (r: UiRoute) => boolean }[] = [
  { id: 'all', label: tr('Toutes', 'All'), test: () => true },
  { id: 'changed', label: tr('Modifiées', 'Changed'), test: (r) => r.status === 'modified' || r.status === 'added' },
  { id: 'impacted', label: tr('Impactées', 'Impacted'), test: (r) => r.status === 'impacted' },
  { id: 'deleted', label: tr('Supprimées', 'Deleted'), test: (r) => r.status === 'deleted' },
];

export interface TreeRow {
  /** Full path of the node (`/products/[id]`). */
  path: string;
  /** Last displayed segment (`/[id]`). */
  label: string;
  depth: number;
  /** Monorepo application (`apps/admin`) the row belongs to, absent outside a monorepo. */
  app?: string;
  /** Absent for an intermediate folder that is not itself a touched page. */
  route?: UiRoute;
}

interface Node {
  path: string;
  route?: UiRoute;
  children: Map<string, Node>;
}

/** List key of a row: a page is identified by (app, route), two applications possibly serving the same URL. */
export const treeRowKey = (row: TreeRow) => `${row.app ?? ''}|${row.path}`;

/**
  * Page tree: one node per URL segment, intermediate folders kept for readability.
  * Monorepo: one tree per application, in folder order (sort by code units, locale-independent).
  * ponytail: no merge of empty folder chains (`/a/b/c`); add it if trees get deep.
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

/** Percentage of differing pixels, readable even for very small values. */
export function fmtMismatch(ratio: number): string {
  const unit = tr(' %', '%');
  if (ratio <= 0) return `0${unit}`;
  const p = ratio * 100;
  if (p < 0.01) return `< ${tr('0,01', '0.01')}${unit}`;
  return `${p.toLocaleString(tr('fr-FR', 'en-US'), { maximumFractionDigits: p < 10 ? 2 : 1 })}${unit}`;
}

const KEYWORDS = /^(?:inherit|initial|unset|revert(?:-layer)?|currentcolor|none|auto)$/i;
const COLOR_RE = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\([\w\s.,%/+#()-]*\))$/i;

/** A single function: the opening parenthesis only closes at the last character (`rgb(0 0 0) url(…)` is rejected). */
function singleCall(v: string): boolean {
  let depth = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '(') depth++;
    else if (v[i] === ')' && --depth === 0 && i !== v.length - 1) return false;
  }
  return depth === 0;
}

/**
  * Functions allowed in a swatch: colors and calculations (empty name = plain parentheses). Substitution functions
  * (`var()`, `env()`, `attr()`, `if()`, `--fn()`…) pass CSS.supports without being validated, and their fallback may contain `url()`:
  * they are rejected, like any unknown function. The name extends back to the previous separator (`--é(` counts as a whole).
 */
const COLOR_FN = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|calc|min|max|clamp)?$/i;
const onlyColorFns = (v: string) => [...v.matchAll(/([^\s(),/*+]*)\(/g)].every((m) => COLOR_FN.test(m[1]));

/**
  * Is the value of a variable a color displayable as a swatch?
  * The value comes from the PR: only a valid `<color>`, without substitution (hence no possible `url()`), is accepted.
 */
export function isColor(value: string | undefined): value is string {
  if (!value) return false;
  const v = value.trim();
  // `\`: a CSS escape (`\65 nv(` = `env(`) would mask the function name; `$`, `@`: SCSS / LESS.
  if (!v || KEYWORDS.test(v) || /[\\$@]/.test(v) || !onlyColorFns(v)) return false;
  // The browser is authoritative (named colors included); without CSS.supports (Node tests), strict pattern.
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') return CSS.supports('color', v);
  return COLOR_RE.test(v) && singleCall(v);
}

/**
  * Does the captured route (`/products/1`) match the route pattern (`/products/[id]`, `/users/:id`, `/blog/[...slug]`)?
  * ponytail: an optional `[[...opt]]` requires at least the preceding “/”; enough to find a screenshot.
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

/** Proportion (width / height) of the thumbnails of a viewport: that of the widest screenshot, bounded between 3:4 and 16:9. */
export function thumbAspect(shots: Pick<Screenshot, 'width' | 'height'>[]): number {
  const ratios = shots.filter((s) => s.width > 0 && s.height > 0).map((s) => s.width / s.height);
  return ratios.length ? Math.min(16 / 9, Math.max(3 / 4, ...ratios)) : 4 / 3;
}

/**
  * Vertical offset (in % of the image height) so that a thumbnail of proportion `aspect` (width / height)
  * shows the first changed area rather than the top of a very long page.
 */
export function thumbOffset(shot: Pick<Screenshot, 'width' | 'height' | 'regions'>, aspect: number): number {
  if (!shot.width || !shot.height || !shot.regions.length) return 0;
  const visible = shot.width / aspect / shot.height; // share of the height visible in the thumbnail
  if (visible >= 1) return 0;
  const top = Math.min(...shot.regions.map((r) => r.y)) / shot.height;
  return Math.max(0, Math.min(top - visible * 0.15, 1 - visible)) * 100;
}

/** Position of an area as percentages of the image (for an absolute layer). */
export function regionStyle(r: Region, width: number, height: number) {
  return {
    left: `${(r.x / width) * 100}%`,
    top: `${(r.y / height) * 100}%`,
    width: `${(r.w / width) * 100}%`,
    height: `${(r.h / height) * 100}%`,
  };
}

/** Maximum zoom: beyond it, a 1:1 screenshot gets blurry and the area loses its context. */
const MAX_ZOOM = 3;

/** Zoom factor to frame an area in a stage of `stageW` × `stageH` pixels. */
export function zoomFor(r: Region, stageW: number, stageH: number, fit: number): number {
  const z = Math.min((stageW - 96) / Math.max(r.w, 1), (stageH - 96) / Math.max(r.h, 1));
  return Math.max(fit, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));
}

export const viewportsOf = (shots: Screenshot[]) => [...new Set(shots.map((s) => s.viewport))].sort((a, b) => a.localeCompare(b));

export const isDifferent = (s: Screenshot) => s.status !== 'unchanged';
