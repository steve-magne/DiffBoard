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
  /** Files tracked by git at the head belonging to the module. */
  fileCount: number;
  status: ModuleStatus;
  additions: number;
  deletions: number;
  changedFiles: string[];
  /** For an “impacted” module: modified modules it depends on (directly or not). */
  impactedBy: string[];
  /** Number of modules depending on this one (at the head). */
  fanIn: number;
  fanOut: number;
  /** Among `changedFiles`, skimmable files (lockfile, generated, formatting, pure rename). */
  skippableFiles?: number;
  /** Synthetic module grouping files not covered by the project map. */
  unmapped?: boolean;
  /** Ids of the architecture spectrum findings concerning this module. */
  findingIds?: string[];
}

export interface ArchEdge {
  from: string;
  to: string;
  /** Number of underlying file→file imports (at the head, or at the base if removed). */
  weight: number;
  status: 'unchanged' | 'added' | 'removed';
  /** Violated map rule, if any. */
  violation?: string;
  /** Examples of underlying file→file imports (10 at most, new ones first). */
  imports?: [string, string][];
  /** File→file imports added by the PR on this edge. */
  newImports?: number;
  /** File→file imports removed by the PR on this edge. */
  removedImports?: number;
}

export interface FileNode {
  id: string; // chemin
  module: string;
  status: 'changed' | 'impacted' | 'context';
  /** For a “changed” file: nature of the change. */
  change?: ChangeStatus;
}

export interface FileEdge {
  from: string;
  to: string;
  status: 'unchanged' | 'added' | 'removed';
}

export interface BlastRadius {
  file: string;
  /** Files depending transitively on `file` (truncated to `limit`), closest first. */
  dependents: string[];
  total: number;
  modules: string[];
  /** Direct dependents (importing `file` without intermediary). */
  direct?: number;
}

export interface ArchitectureResult {
  layers: ArchLayer[];
  modules: ArchModule[];
  edges: ArchEdge[];
  /** `omitted`: nodes dropped by the display cap. */
  fileGraph: { nodes: FileNode[]; edges: FileEdge[]; omitted?: number };
  blastRadius: BlastRadius[];
  /** Dependency cycles between modules introduced by the PR. */
  newCycles: string[][];
  findings: Finding[];
}
