import type { Finding } from './core.js';

/** Signal family, to group findings in the Security tab. */
export type SecurityCategory = 'secrets' | 'code' | 'ci' | 'container' | 'access';

/** Complement of a security finding (same id as in `findings`). */
export interface SecuritySignal {
  findingId: string;
  category: SecurityCategory;
  /** What the reviewer must check or fix. */
  advice: string;
  /** Excerpt of the line concerned, secrets masked (first 4 characters + ****), truncated to 120 characters. */
  snippet?: string;
  /** Number of occurrences of the same pattern in the file (the finding points to the first). */
  occurrences: number;
}

export interface SecurityResult {
  /** Sensitive files touched (auth, crypto, payment, permissions…). */
  sensitiveFiles: { file: string; reason: string }[];
  findings: Finding[];
  signals: SecuritySignal[];
}
