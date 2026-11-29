import type { Finding } from './core.js';

export type Ecosystem = 'npm' | 'pip' | 'poetry' | 'go' | 'cargo' | 'maven' | 'gradle' | 'composer' | 'gem' | 'nuget' | 'docker' | 'actions';

export interface DependencyChange {
  name: string;
  from?: string;
  to?: string;
  kind: 'added' | 'removed' | 'upgraded' | 'downgraded' | 'changed';
  bump?: 'major' | 'minor' | 'patch' | 'prerelease' | 'unknown';
  /** Dépendance de développement / test. */
  dev: boolean;
}

export interface Manifest {
  file: string;
  ecosystem: Ecosystem;
  status: 'added' | 'modified' | 'deleted';
  changes: DependencyChange[];
}

export interface DependenciesResult {
  manifests: Manifest[];
  lockfiles: { file: string; additions: number; deletions: number; packagesChanged?: number }[];
  findings: Finding[];
}
