// Types shared between the CLI (Node) and the viewer (browser). No runtime dependency here.

export type Severity = 'info' | 'warning' | 'critical';

export type Spectrum =
  | 'architecture'
  | 'ui'
  | 'database'
  | 'api'
  | 'dependencies'
  | 'infra'
  | 'security'
  | 'tests';

export const SPECTRA: Spectrum[] = ['architecture', 'ui', 'database', 'api', 'dependencies', 'infra', 'security', 'tests'];

export type ChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed';

/** Nature of a file, inferred from its path and content (see src/classify.ts). */
export type FileKind =
  | 'source'
  | 'test'
  | 'style'
  | 'migration'
  | 'schema'
  | 'config'
  | 'ci'
  | 'infra'
  | 'docs'
  | 'i18n'
  | 'lockfile'
  | 'generated'
  | 'asset';

/** A deterministic finding produced by an analyzer. */
export interface Finding {
  /** Stable identifier (same input → same id), e.g. `db.drop-column:users.email`. */
  id: string;
  spectrum: Spectrum;
  severity: Severity;
  title: string;
  detail?: string;
  file?: string;
  line?: number;
}

export interface DiffLine {
  type: 'add' | 'del' | 'ctx';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Text after the second `@@` (often the enclosing function). */
  header: string;
  lines: DiffLine[];
}

/** Exported symbol whose presence changes between base and head (JS/TS, Python, Go…). */
export interface SymbolChange {
  name: string;
  kind: string; // function, class, const, type, interface, enum, def…
  change: 'added' | 'removed' | 'modified';
  line?: number;
}

export interface FileChange {
  path: string;
  oldPath?: string;
  status: ChangeStatus;
  kind: FileKind;
  language?: string;
  additions: number;
  deletions: number;
  binary: boolean;
  /** The change disappears when ignoring whitespace (`git diff -w`). */
  whitespaceOnly: boolean;
  /** Id of the project map module the file belongs to. */
  module: string;
  /** Why the reviewer may skim this file (lockfile, generated, formatting…). */
  skippable?: string;
  hunks: Hunk[];
  /** Hunks were truncated (file too big). */
  truncated?: boolean;
  symbols?: SymbolChange[];
}

export interface RiskFactor {
  id: string;
  label: string;
  points: number;
  detail: string;
}

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface Risk {
  score: number; // 0..100
  level: RiskLevel;
  factors: RiskFactor[];
}

export interface SpectrumStatus {
  /** Is the spectrum concerned by the PR? */
  touched: boolean;
  severity: Severity | 'none';
  count: number;
  /** Short sentence, e.g. “2 tables changed, 1 dropped column”. */
  headline: string;
}

export interface KindStats {
  files: number;
  additions: number;
  deletions: number;
}

export interface Summary {
  files: number;
  additions: number;
  deletions: number;
  modulesTouched: number;
  /** Changed lines the reviewer may skim (lockfiles, generated, formatting, pure renames). */
  skippableLines: number;
  skippableFiles: number;
  /** Deterministic estimate of the careful review time, in minutes. */
  reviewMinutes: number;
  byKind: Partial<Record<FileKind, KindStats>>;
  risk: Risk;
  spectra: Record<Spectrum, SpectrumStatus>;
}

export type GuideGroup = 'contracts' | 'core' | 'interface' | 'config' | 'tests' | 'docs' | 'skim';

export interface GuideItem {
  path: string;
  group: GuideGroup;
  /** Smaller = read first. */
  order: number;
  reasons: string[];
  findings: number;
  severity: Severity | 'none';
}

export interface CommitInfo {
  sha: string;
  shortSha: string;
  ref?: string;
  date: string; // ISO 8601 (commit date, not execution date → determinism)
  subject?: string;
  author?: string;
}

export interface PullRequestInfo {
  number?: number;
  title?: string;
  url?: string;
  author?: string;
  body?: string;
}
