import type { Finding } from './core.js';

export interface SecurityResult {
  /** Fichiers sensibles touchés (auth, crypto, paiement, permissions…). */
  sensitiveFiles: { file: string; reason: string }[];
  findings: Finding[];
}
