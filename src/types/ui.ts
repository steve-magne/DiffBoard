import type { Finding } from './core.js';

export interface UiRoute {
  route: string; // ex. /products/[id]
  /**
    * Root folder of the application when the route comes from a monorepo (e.g. `apps/admin`), absent otherwise.
    * A route is identified by the pair (app, route): two applications may serve the same URL.
   */
  app?: string;
  file: string;
  status: 'added' | 'modified' | 'deleted' | 'impacted';
  /** Changed files impacting the route through the import graph (the 5 closest). */
  via: string[];
  /** Total number of changed files behind the impact (`via` is limited to 5). */
  viaTotal?: number;
}

export interface UiComponent {
  file: string;
  name: string;
  status: 'added' | 'modified' | 'deleted';
  /** Former path if the file was renamed. */
  oldFile?: string;
  /** Routes using this component (transitively): the URL, or `app:URL` in a monorepo (e.g. `apps/admin:/settings`). */
  usedBy: string[];
  /** Props added/removed, statically detected (React/Vue/Svelte). */
  propsAdded: string[];
  propsRemoved: string[];
}

export interface UiToken {
  /** `--color-primary`, `$spacing`, `@radius`… */
  name: string;
  /** Selector declaring the variable (`:root`, `[data-theme=dark]`…), empty at root level (SCSS/LESS). */
  scope?: string;
  before?: string;
  after?: string;
}

export interface UiStyleChange {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  /** CSS selectors / variables touched. */
  selectors: string[];
  tokens: UiToken[];
  /** Routes loading this stylesheet (transitively), same format as `UiComponent.usedBy`. */
  usedBy?: string[];
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Screenshot {
  id: string; // normalized `${route}@${viewport}`
  route: string;
  viewport: string;
  width: number;
  height: number;
  /** Paths relative to the report (`shots/` folder). */
  base?: string;
  head?: string;
  diff?: string;
  /** Ratio of differing pixels (0..1). */
  mismatch: number;
  regions: Region[];
  status: 'changed' | 'unchanged' | 'added' | 'removed';
  /** Capture error (HTTP 500, timeout…) on the base or head side. */
  error?: string;
}

export interface UiResult {
  frameworks: string[];
  routes: UiRoute[];
  components: UiComponent[];
  styles: UiStyleChange[];
  screenshots: Screenshot[];
  findings: Finding[];
}
