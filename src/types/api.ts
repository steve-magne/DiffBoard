import type { Finding } from './core.js';

export interface ApiSpecChange {
  kind: 'added' | 'removed' | 'modified';
  /** ex. `GET /users/{id}`, `Query.user`, `components.schemas.User.email`. */
  target: string;
  detail: string;
  breaking: boolean;
}

export interface ApiSpec {
  file: string;
  format: 'openapi' | 'graphql' | 'protobuf' | 'jsonschema';
  status: 'added' | 'modified' | 'deleted';
  changes: ApiSpecChange[];
}

export interface ApiEndpoint {
  method: string; // GET, POST… ou `*`, `QUERY`, `MUTATION`, `RPC`
  path: string;
  file: string;
  line?: number;
  framework: string;
  status: 'added' | 'removed' | 'modified';
}

export interface PublicApiChange {
  file: string;
  symbol: string;
  kind: string;
  change: 'added' | 'removed' | 'modified';
  /** Nombre de fichiers qui importent ce fichier (au head ou à la base si supprimé). */
  dependents: number;
}

export interface ApiResult {
  specs: ApiSpec[];
  endpoints: ApiEndpoint[];
  publicApi: PublicApiChange[];
  findings: Finding[];
}
