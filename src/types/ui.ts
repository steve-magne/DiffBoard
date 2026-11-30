import type { Finding } from './core.js';

export interface UiRoute {
  route: string; // ex. /products/[id]
  /**
   * Dossier racine de l'application quand la route vient d'un monorepo (ex. `apps/admin`), absent sinon.
   * Une route est identifiée par le couple (app, route) : deux applications peuvent servir la même URL.
   */
  app?: string;
  file: string;
  status: 'added' | 'modified' | 'deleted' | 'impacted';
  /** Fichiers modifiés qui impactent la route via le graphe d'imports (les 5 plus proches). */
  via: string[];
  /** Nombre total de fichiers modifiés à l'origine de l'impact (`via` est limité à 5). */
  viaTotal?: number;
}

export interface UiComponent {
  file: string;
  name: string;
  status: 'added' | 'modified' | 'deleted';
  /** Ancien chemin si le fichier a été renommé. */
  oldFile?: string;
  /** Routes qui utilisent (transitivement) ce composant : l'URL, ou `app:URL` en monorepo (ex. `apps/admin:/settings`). */
  usedBy: string[];
  /** Props ajoutées/supprimées détectées statiquement (React/Vue/Svelte). */
  propsAdded: string[];
  propsRemoved: string[];
}

export interface UiToken {
  /** `--color-primary`, `$spacing`, `@radius`… */
  name: string;
  /** Sélecteur où la variable est déclarée (`:root`, `[data-theme=dark]`…), vide au niveau racine (SCSS/LESS). */
  scope?: string;
  before?: string;
  after?: string;
}

export interface UiStyleChange {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  /** Sélecteurs / variables CSS touchés. */
  selectors: string[];
  tokens: UiToken[];
  /** Routes qui chargent (transitivement) cette feuille de style (même format que `UiComponent.usedBy`). */
  usedBy?: string[];
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Screenshot {
  id: string; // `${route}@${viewport}` normalisé
  route: string;
  viewport: string;
  width: number;
  height: number;
  /** Chemins relatifs au rapport (dossier `shots/`). */
  base?: string;
  head?: string;
  diff?: string;
  /** Ratio de pixels différents (0..1). */
  mismatch: number;
  regions: Region[];
  status: 'changed' | 'unchanged' | 'added' | 'removed';
  /** Erreur de capture (HTTP 500, délai dépassé…) côté base ou head. */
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
