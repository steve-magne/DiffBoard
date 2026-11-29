import type { Finding, Severity, Spectrum } from '../types/index.js';

export function finding(
  spectrum: Spectrum,
  severity: Severity,
  id: string,
  title: string,
  extra: { detail?: string; file?: string; line?: number } = {},
): Finding {
  return { id: `${spectrum}.${id}`, spectrum, severity, title, ...extra };
}

/** Tri déterministe des constats : sévérité, puis fichier, puis id. */
const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || a.id.localeCompare(b.id),
  );
}

/** Retire les doublons par id (premier gardé). */
export function uniqueFindings(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((f) => !seen.has(f.id) && seen.add(f.id));
}
