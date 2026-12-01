import type { Finding } from './core.js';

export type InfraCategory = 'ci' | 'docker' | 'kubernetes' | 'helm' | 'terraform' | 'serverless' | 'env' | 'config' | 'build' | 'iac';

export interface InfraItem {
  file: string;
  category: InfraCategory;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Deterministic facts, e.g. “Base image: node:18 → node:22”. */
  facts: string[];
}

export interface EnvVarChange {
  name: string;
  status: 'added' | 'removed';
  file: string;
  /** `env`: declared in a .env* file; `code`: newly read by the code (process.env.X…). */
  source: 'env' | 'code';
  line?: number;
  /** For `source: code`: the variable appears in a .env.example template of the repository. */
  documented?: boolean;
}

export interface InfraResult {
  items: InfraItem[];
  envVars: EnvVarChange[];
  findings: Finding[];
}
