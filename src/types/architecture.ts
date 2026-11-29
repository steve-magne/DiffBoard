import type { Finding } from './core.js';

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
}

export interface ArchEdge {
  from: string;
  to: string;
  /** Nombre d'imports fichier→fichier sous-jacents (au head, ou à la base si supprimé). */
  weight: number;
  status: 'unchanged' | 'added' | 'removed';
  /** Règle de cartographie violée, le cas échéant. */
  violation?: string;
}

export interface FileNode {
  id: string; // chemin
  module: string;
  status: 'changed' | 'impacted' | 'context';
}

export interface FileEdge {
  from: string;
  to: string;
  status: 'unchanged' | 'added' | 'removed';
}

export interface BlastRadius {
  file: string;
  /** Fichiers dépendant transitivement de `file` (tronqué à `limit`). */
  dependents: string[];
  total: number;
  modules: string[];
}

export interface ArchitectureResult {
  layers: ArchLayer[];
  modules: ArchModule[];
  edges: ArchEdge[];
  fileGraph: { nodes: FileNode[]; edges: FileEdge[] };
  blastRadius: BlastRadius[];
  /** Cycles de dépendances entre modules introduits par la PR. */
  newCycles: string[][];
  findings: Finding[];
}
