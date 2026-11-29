import type { Finding } from './core.js';

export interface UiRoute {
  route: string; // ex. /products/[id]
  file: string;
  status: 'added' | 'modified' | 'deleted' | 'impacted';
  /** Fichiers modifiés qui impactent la route via le graphe d'imports. */
  via: string[];
}

export interface UiComponent {
  file: string;
  name: string;
  status: 'added' | 'modified' | 'deleted';
  /** Routes qui utilisent (transitivement) ce composant. */
  usedBy: string[];
  /** Props ajoutées/supprimées détectées statiquement (React/Vue/Svelte). */
  propsAdded: string[];
  propsRemoved: string[];
}

export interface UiStyleChange {
  file: string;
  status: 'added' | 'modified' | 'deleted';
  /** Sélecteurs / variables CSS touchés. */
  selectors: string[];
  tokens: { name: string; before?: string; after?: string }[];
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
}

export interface UiResult {
  frameworks: string[];
  routes: UiRoute[];
  components: UiComponent[];
  styles: UiStyleChange[];
  screenshots: Screenshot[];
  findings: Finding[];
}
