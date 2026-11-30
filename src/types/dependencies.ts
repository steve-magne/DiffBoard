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
  /** Section du manifeste, ex. `devDependencies`, `tool.poetry.group.test`, `test` (scope Maven). */
  section?: string;
  /** Précision lisible, ex. « devDependencies → dependencies ». */
  note?: string;
  /** Ligne de la déclaration dans le manifeste (head, ou base si retirée). */
  line?: number;
}

export interface Manifest {
  file: string;
  ecosystem: Ecosystem;
  status: 'added' | 'modified' | 'deleted';
  changes: DependencyChange[];
}

export interface Lockfile {
  file: string;
  additions: number;
  deletions: number;
  /** Paquets dont la présence ou la version change (estimation lexicale). */
  packagesChanged?: number;
  packagesAdded?: number;
  packagesRemoved?: number;
  packagesUpdated?: number;
}

export interface DependenciesResult {
  manifests: Manifest[];
  lockfiles: Lockfile[];
  findings: Finding[];
}
