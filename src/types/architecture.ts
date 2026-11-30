import type { ChangeStatus, Finding } from './core.js';

export type ModuleStatus = 'added' | 'modified' | 'deleted' | 'impacted' | 'unchanged';

export interface ArchLayer {
  id: string;
  name: string;
  order: number;
}

export interface ArchModule {
  id: string;
  name: string;
  description?: string;
  layer?: string;
  paths: string[];
  owners: string[];
  critical: boolean;
  /** Fichiers suivis par git au head appartenant au module. */
  fileCount: number;
  status: ModuleStatus;
  additions: number;
  deletions: number;
  changedFiles: string[];
  /** Pour un module « impacted » : modules modifiés dont il dépend (directement ou non). */
  impactedBy: string[];
  /** Nombre de modules qui dépendent de celui-ci (au head). */
  fanIn: number;
  fanOut: number;
  /** Parmi `changedFiles`, fichiers survolables (lockfile, généré, formatage, renommage pur). */
  skippableFiles?: number;
  /** Module synthétique regroupant des fichiers non couverts par la cartographie. */
  unmapped?: boolean;
  /** Ids des constats du spectre architecture qui concernent ce module. */
  findingIds?: string[];
}

export interface ArchEdge {
  from: string;
  to: string;
  /** Nombre d'imports fichier→fichier sous-jacents (au head, ou à la base si supprimé). */
  weight: number;
  status: 'unchanged' | 'added' | 'removed';
  /** Règle de cartographie violée, le cas échéant. */
  violation?: string;
  /** Exemples d'imports fichier→fichier sous-jacents (10 au plus, nouveaux d'abord). */
  imports?: [string, string][];
  /** Imports fichier→fichier ajoutés par la PR sur cette arête. */
  newImports?: number;
  /** Imports fichier→fichier retirés par la PR sur cette arête. */
  removedImports?: number;
}

export interface FileNode {
  id: string; // chemin
  module: string;
  status: 'changed' | 'impacted' | 'context';
  /** Pour un fichier « changed » : nature du changement. */
  change?: ChangeStatus;
}

export interface FileEdge {
  from: string;
  to: string;
  status: 'unchanged' | 'added' | 'removed';
}

export interface BlastRadius {
  file: string;
  /** Fichiers dépendant transitivement de `file` (tronqué à `limit`), les plus proches d'abord. */
  dependents: string[];
  total: number;
  modules: string[];
  /** Dépendants directs (qui importent `file` sans intermédiaire). */
  direct?: number;
}

export interface ArchitectureResult {
  layers: ArchLayer[];
  modules: ArchModule[];
  edges: ArchEdge[];
  /** `omitted` : nœuds écartés par le plafond d'affichage. */
  fileGraph: { nodes: FileNode[]; edges: FileEdge[]; omitted?: number };
  blastRadius: BlastRadius[];
  /** Cycles de dépendances entre modules introduits par la PR. */
  newCycles: string[][];
  findings: Finding[];
}
