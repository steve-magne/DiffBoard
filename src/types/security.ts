import type { Finding } from './core.js';

/** Famille de signal, pour regrouper les constats dans l'onglet Sécurité. */
export type SecurityCategory = 'secrets' | 'code' | 'ci' | 'container' | 'access';

/** Complément d'un constat de sécurité (même id que dans `findings`). */
export interface SecuritySignal {
  findingId: string;
  category: SecurityCategory;
  /** Ce que le relecteur doit vérifier ou corriger. */
  advice: string;
  /** Extrait de la ligne concernée, secrets masqués (4 premiers caractères + ****), tronqué à 120 caractères. */
  snippet?: string;
  /** Nombre d'occurrences du même motif dans le fichier (le constat pointe la première). */
  occurrences: number;
}

export interface SecurityResult {
  /** Fichiers sensibles touchés (auth, crypto, paiement, permissions…). */
  sensitiveFiles: { file: string; reason: string }[];
  findings: Finding[];
  signals: SecuritySignal[];
}
