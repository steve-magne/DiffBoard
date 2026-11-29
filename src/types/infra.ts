import type { Finding } from './core.js';

export type InfraCategory = 'ci' | 'docker' | 'kubernetes' | 'helm' | 'terraform' | 'serverless' | 'env' | 'config' | 'build' | 'iac';

export interface InfraItem {
  file: string;
  category: InfraCategory;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  /** Faits déterministes, ex. « Image de base : node:18 → node:22 ». */
  facts: string[];
}

export interface EnvVarChange {
  name: string;
  status: 'added' | 'removed';
  file: string;
}

export interface InfraResult {
  items: InfraItem[];
  envVars: EnvVarChange[];
  findings: Finding[];
}
