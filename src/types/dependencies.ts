import type { Finding } from './core.js';

export type Ecosystem = 'npm' | 'pip' | 'poetry' | 'go' | 'cargo' | 'maven' | 'gradle' | 'composer' | 'gem' | 'nuget' | 'docker' | 'actions';

export interface DependencyChange {
  name: string;
  from?: string;
  to?: string;
  kind: 'added' | 'removed' | 'upgraded' | 'downgraded' | 'changed';
  bump?: 'major' | 'minor' | 'patch' | 'prerelease' | 'unknown';
  /** Development / test dependency. */
  dev: boolean;
  /** Manifest section, e.g. `devDependencies`, `tool.poetry.group.test`, `test` (Maven scope). */
  section?: string;
  /** Readable detail, e.g. “devDependencies → dependencies”. */
  note?: string;
  /** Line of the declaration in the manifest (head, or base if removed). */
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
  /** Packages whose presence or version changes (lexical estimate). */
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
