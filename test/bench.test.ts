// Truthfulness judge: each case of bench/fixtures/ describes a PR (base, head) and the expected or forbidden
// findings. The test measures recall, false positives, noise and risk calibration, then applies a ratchet: no case
// may regress against bench/baseline.json. `BENCH_UPDATE=1 npm run bench` rewrites the baseline (reviewed in a PR).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { SPECTRA, type Finding, type RiskLevel } from '../src/types/index.js';
import { makeReport, type Files } from './helpers.js';

interface Expected {
  tags: { persona: string[]; tech: string[] };
  /** `[severity:]id` patterns, `*` wildcard: findings that must appear. */
  must: string[];
  /** Findings that must not appear (known false positives, excessive severity). */
  mustNot: string[];
  /** Budget de bruit : nombre maximal de constats. */
  maxFindings?: number;
  /** Expected risk level (score calibration). */
  level?: RiskLevel;
}

export interface CaseScore {
  must: number;
  missed: string[];
  falsePositives: string[];
  findings: number;
  overBudget: number;
  levelGap: number;
}

const CASES = fileURLToPath(new URL('../bench/fixtures/', import.meta.url));
const BASELINE = fileURLToPath(new URL('../bench/baseline.json', import.meta.url));
const OUT = fileURLToPath(new URL('../.diffboard-out/', import.meta.url));
const LEVELS: RiskLevel[] = ['low', 'medium', 'high', 'critical'];

/** `warning:db.*` or `db.*` (any severity) → regular expression on `severity:id`. */
export function matcher(pattern: string): RegExp {
  const full = /^(info|warning|critical):/.test(pattern) ? pattern : `*:${pattern}`;
  return new RegExp(`^${full.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
}

export function scoreCase(findings: Finding[], level: RiskLevel, exp: Expected): CaseScore {
  const keys = findings.map((f) => `${f.severity}:${f.id}`);
  const hit = (p: string) => keys.some((k) => matcher(p).test(k));
  return {
    must: exp.must.length,
    missed: exp.must.filter((p) => !hit(p)),
    falsePositives: keys.filter((k) => exp.mustNot.some((p) => matcher(p).test(k))),
    findings: keys.length,
    overBudget: Math.max(0, keys.length - (exp.maxFindings ?? Infinity)),
    levelGap: exp.level ? Math.abs(LEVELS.indexOf(level) - LEVELS.indexOf(exp.level)) : 0,
  };
}

const ids = readdirSync(CASES).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort();
const baseline: Record<string, CaseScore> = JSON.parse(readFileSync(BASELINE, 'utf8')).cases;
const results: Record<string, CaseScore & { tags: Expected['tags']; found: string[] }> = {};

describe('bench: truthfulness on the labelled corpus', () => {
  it.each(ids)('%s', async (id) => {
    const mod = (await import(`${CASES}${id}.mjs`)) as { base: Files; head: Files; expected: Expected };
    const { report } = await makeReport(mod.base, mod.head);
    const findings = SPECTRA.flatMap((s) => report[s].findings);
    const score = scoreCase(findings, report.summary.risk.level, mod.expected);
    results[id] = { ...score, tags: mod.expected.tags, found: findings.map((f) => `${f.severity}:${f.id}`) };
    if (process.env.BENCH_UPDATE) return;

    // Ratchet: a case absent from the baseline must be perfect; a known case must not regress.
    const ref = baseline[id] ?? { missed: [], falsePositives: [], overBudget: 0, levelGap: 0 };
    expect(score.missed.filter((p) => !ref.missed.includes(p)), 'expected findings missing').toEqual([]);
    expect(score.falsePositives.length, `false positives: ${score.falsePositives.join(', ')}`).toBeLessThanOrEqual(ref.falsePositives.length);
    expect(score.overBudget, `${score.findings} findings, noise budget exceeded`).toBeLessThanOrEqual(ref.overBudget);
    expect(score.levelGap, 'risk level poorly calibrated').toBeLessThanOrEqual(ref.levelGap);
  });

  it('patterns recognize severity and wildcard', () => {
    expect(matcher('db.drop:*').test('critical:db.drop:users')).toBe(true);
    expect(matcher('warning:db.*').test('critical:db.drop:users')).toBe(false);
    expect(matcher('api.x:app/[id]/route.ts').test('info:api.x:app/[id]/route.ts')).toBe(true);
  });
});

afterAll(() => {
  if (Object.keys(results).length !== ids.length) return; // partial run (filter): nothing to write
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}bench.json`, JSON.stringify(results, null, 2) + '\n');
  writeFileSync(`${OUT}bench.md`, summarize(results));
  if (process.env.BENCH_UPDATE) {
    const cases = Object.fromEntries(Object.entries(results).map(([id, { tags, found, ...s }]) => [id, s]));
    writeFileSync(BASELINE, JSON.stringify({ cases }, null, 2) + '\n');
  }
});

/** Markdown table by persona and technology: recall, false positives, noise budget overruns. */
function summarize(all: typeof results): string {
  const rows = (axis: 'persona' | 'tech') => {
    const groups = new Map<string, CaseScore[]>();
    for (const r of Object.values(all)) for (const t of r.tags[axis]) groups.set(t, [...(groups.get(t) ?? []), r]);
    return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([t, rs]) => {
      const must = rs.reduce((n, r) => n + r.must, 0);
      const missed = rs.reduce((n, r) => n + r.missed.length, 0);
      const recall = must ? `${Math.round((100 * (must - missed)) / must)}%` : '—';
      const sum = (k: 'overBudget' | 'levelGap') => rs.reduce((n, r) => n + r[k], 0);
      return `| ${axis} | ${t} | ${rs.length} | ${recall} | ${rs.reduce((n, r) => n + r.falsePositives.length, 0)} | ${sum('overBudget')} | ${sum('levelGap')} |`;
    });
  };
  return [
    '### DiffBoard bench — truthfulness',
    '',
    '| Axis | Tag | Cases | Recall | False positives | Noise over budget | Level gap |',
    '|---|---|--:|--:|--:|--:|--:|',
    ...rows('persona'),
    ...rows('tech'),
    '',
  ].join('\n');
}
