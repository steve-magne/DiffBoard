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
  /** Version declared by the contract (OpenAPI `info.version`), at the base and at the head. */
  version?: { base?: string; head?: string };
  /** The contract could not be read (invalid YAML/JSON): diff unavailable. */
  error?: string;
}

export interface ApiEndpoint {
  method: string; // GET, POST… or `*`, `QUERY`, `MUTATION`, `RPC`
  path: string;
  file: string;
  line?: number;
  framework: string;
  status: 'added' | 'removed' | 'modified';
  /** Original file when the endpoint was moved from one file to another. */
  movedFrom?: string;
  /**
    * Does the endpoint appear in an OpenAPI contract of the repository (head, or base if removed)?
    * Absent when the repository has no OpenAPI contract or the method is unknown.
   */
  documented?: boolean;
}

export interface PublicApiChange {
  file: string;
  symbol: string;
  kind: string;
  change: 'added' | 'removed' | 'modified';
  /** Number of files importing this file (at the head, or at the base if deleted). */
  dependents: number;
  /** Line of the declaration at the head (absent if the symbol was removed). */
  line?: number;
  /** Normalized declaration line, before and after. */
  signature?: { before?: string; after?: string };
  /** Signature changed but compatible for existing callers (optional parameters added). */
  compatible?: boolean;
  /** Nature of a breaking change, when it reads on the declaration (e.g. “becomes asynchronous…”). */
  note?: string;
  /** Head files that import this file and mention the (removed or changed) symbol. */
  usedBy?: string[];
}

export interface ApiResult {
  specs: ApiSpec[];
  endpoints: ApiEndpoint[];
  publicApi: PublicApiChange[];
  findings: Finding[];
}
