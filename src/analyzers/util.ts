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

/**
 * La position `index` de la ligne tombe-t-elle dans une chaîne ('…', "…", `…`) ou une regex littérale (/…/) ?
 * Évite de signaler du code « dangereux » qui n'est qu'une donnée : fixtures de test, motifs d'un détecteur…
 * ponytail: analyse ligne par ligne ; une chaîne ouverte sur une ligne précédente n'est pas suivie.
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
    } else if (c === '/' && line[i + 1] === '/') return false; // commentaire de fin de ligne
  }
  return quote !== undefined;
}
