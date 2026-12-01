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

/**
  * String comparison by code units, independent of the machine locale.
  * Use for EVERY sort that ends up in the report: `localeCompare` follows LANG/LC_ALL and breaks determinism.
 */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Deterministic sort of findings: severity, then file, then id. */
const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || cmp(a.file ?? '', b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || cmp(a.id, b.id),
  );
}

/** Removes duplicates by id (first one kept). */
export function uniqueFindings(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((f) => !seen.has(f.id) && seen.add(f.id));
}

/**
  * Does position `index` of the line fall inside a string ('…', "…", `…`) or a regex literal (/…/)?
  * Avoids flagging “dangerous” code that is only data: test fixtures, patterns of a detector…
  * ponytail: line-by-line analysis; a string opened on a previous line is not tracked.
 */
export function insideLiteral(line: string, index: number, regex = true): boolean {
  let quote: string | undefined;
  let inClass = false;
  for (let i = 0; i < index && i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (quote !== '/') {
        if (c === quote) quote = undefined;
      } else if (inClass) inClass = c !== ']';
      else if (c === '[') inClass = true;
      else if (c === '/') quote = undefined;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (regex && c === '/' && line[i + 1] !== '/' && line[i + 1] !== '*') {
      const before = line.slice(0, i).trimEnd();
      if (!before || /[(,=:[!&|?{};+\-*%<>~^]$/.test(before) || /\b(return|typeof|case|in|of)$/.test(before)) quote = '/';
    } else if (c === '/' && line[i + 1] === '/') return false; // end-of-line comment
  }
  return quote !== undefined;
}
