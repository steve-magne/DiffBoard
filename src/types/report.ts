import type { CommitInfo, FileChange, GuideItem, PullRequestInfo, Summary } from './core.js';
import type { ArchitectureResult } from './architecture.js';
import type { UiResult } from './ui.js';
import type { DatabaseResult } from './database.js';
import type { ApiResult } from './api.js';
import type { DependenciesResult } from './dependencies.js';
import type { InfraResult } from './infra.js';
import type { SecurityResult } from './security.js';
import type { TestsResult } from './tests.js';

export const REPORT_VERSION = 1;

export interface Report {
  version: typeof REPORT_VERSION;
  tool: { name: 'diffboard'; version: string };
  /** Langue des textes du rapport (constats, synthèses) et du viewer. Absente : français. */
  lang?: 'fr' | 'en';
  /** Date du commit head : le rapport ne dépend pas de l'heure d'exécution. */
  generatedAt: string;
  repo: { name: string; url?: string };
  project: { name: string; description?: string };
  /** Origine de la cartographie : versionnée (`.diffboard/map.yml`) ou détectée à la volée. */
  map: { source: 'file' | 'auto'; modules: number; layers: number };
  pr?: PullRequestInfo;
  base: CommitInfo;
  head: CommitInfo;
  commits: CommitInfo[];
  summary: Summary;
  guide: GuideItem[];
  files: FileChange[];
  architecture: ArchitectureResult;
  ui: UiResult;
  database: DatabaseResult;
  api: ApiResult;
  dependencies: DependenciesResult;
  infra: InfraResult;
  security: SecurityResult;
  tests: TestsResult;
}
