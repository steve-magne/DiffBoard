// Types partagés entre la CLI (Node) et le viewer (navigateur). Aucune dépendance runtime ici.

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

/** Nature d'un fichier, déduite de son chemin et de son contenu (voir src/classify.ts). */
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

/** Un constat déterministe produit par un analyseur. */
export interface Finding {
  /** Identifiant stable (même entrée → même id), ex. `db.drop-column:users.email`. */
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
  /** Texte après le second `@@` (souvent la fonction englobante). */
  header: string;
  lines: DiffLine[];
}

/** Symbole exporté dont la présence change entre base et head (JS/TS, Python, Go…). */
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
  /** Le changement disparaît en ignorant les espaces (`git diff -w`). */
  whitespaceOnly: boolean;
  /** Id du module de la cartographie auquel appartient le fichier. */
  module: string;
  /** Raison pour laquelle le relecteur peut survoler ce fichier (lockfile, généré, formatage…). */
  skippable?: string;
  hunks: Hunk[];
  /** Les hunks ont été tronqués (fichier trop gros). */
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
  /** Le spectre est-il concerné par la PR ? */
  touched: boolean;
  severity: Severity | 'none';
  count: number;
  /** Phrase courte, ex. « 2 tables modifiées, 1 suppression de colonne ». */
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
  /** Lignes modifiées que le relecteur peut survoler (lockfiles, générés, formatage, renommages purs). */
  skippableLines: number;
  skippableFiles: number;
  /** Estimation déterministe du temps de revue attentive, en minutes. */
  reviewMinutes: number;
  byKind: Partial<Record<FileKind, KindStats>>;
  risk: Risk;
  spectra: Record<Spectrum, SpectrumStatus>;
}

export type GuideGroup = 'contracts' | 'core' | 'interface' | 'config' | 'tests' | 'docs' | 'skim';

export interface GuideItem {
  path: string;
  group: GuideGroup;
  /** Plus petit = à lire en premier. */
  order: number;
  reasons: string[];
  findings: number;
  severity: Severity | 'none';
}

export interface CommitInfo {
  sha: string;
  shortSha: string;
  ref?: string;
  date: string; // ISO 8601 (date du commit, pas de l'exécution → déterminisme)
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
