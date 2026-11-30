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
  /** Version déclarée par le contrat (`info.version` OpenAPI), à la base et au head. */
  version?: { base?: string; head?: string };
  /** Le contrat n'a pas pu être lu (YAML/JSON invalide) : diff indisponible. */
  error?: string;
}

export interface ApiEndpoint {
  method: string; // GET, POST… ou `*`, `QUERY`, `MUTATION`, `RPC`
  path: string;
  file: string;
  line?: number;
  framework: string;
  status: 'added' | 'removed' | 'modified';
  /** Fichier d'origine quand l'endpoint a été déplacé d'un fichier à un autre. */
  movedFrom?: string;
  /**
   * L'endpoint figure-t-il dans un contrat OpenAPI du dépôt (head, ou base s'il est retiré) ?
   * Absent quand le dépôt n'a pas de contrat OpenAPI ou que la méthode est inconnue.
   */
  documented?: boolean;
}

export interface PublicApiChange {
  file: string;
  symbol: string;
  kind: string;
  change: 'added' | 'removed' | 'modified';
  /** Nombre de fichiers qui importent ce fichier (au head ou à la base si supprimé). */
  dependents: number;
  /** Ligne de la déclaration au head (absente si le symbole a été retiré). */
  line?: number;
  /** Ligne de déclaration normalisée, avant et après. */
  signature?: { before?: string; after?: string };
  /** Signature modifiée mais compatible pour les appelants existants (paramètres optionnels ajoutés). */
  compatible?: boolean;
  /** Nature d'une modification incompatible, quand elle se lit sur la déclaration (ex. « devient asynchrone… »). */
  note?: string;
  /** Fichiers du head qui importent ce fichier et mentionnent le symbole (retiré ou modifié). */
  usedBy?: string[];
}

export interface ApiResult {
  specs: ApiSpec[];
  endpoints: ApiEndpoint[];
  publicApi: PublicApiChange[];
  findings: Finding[];
}
