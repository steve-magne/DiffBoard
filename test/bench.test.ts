// Juge de véracité : chaque cas de bench/fixtures/ décrit une PR (base, head) et les constats attendus ou interdits.
// Le test mesure rappel, faux positifs, bruit et calibration du risque, puis applique un cliquet : aucun cas ne doit
// régresser par rapport à bench/baseline.json. `BENCH_UPDATE=1 npm run bench` réécrit la baseline (relue en PR).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { SPECTRA, type Finding, type RiskLevel } from '../src/types/index.js';
import { makeReport, type Files } from './helpers.js';

interface Expected {
  tags: { persona: string[]; tech: string[] };
  /** Motifs `[severity:]id`, `*` joker : constats qui doivent apparaître. */
  must: string[];
  /** Constats qui ne doivent pas apparaître (faux positifs connus, sévérité excessive). */
  mustNot: string[];
  /** Budget de bruit : nombre maximal de constats. */
  maxFindings?: number;
  /** Niveau de risque attendu (calibration du score). */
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

/** `warning:db.*` ou `db.*` (toute sévérité) → expression régulière sur `severity:id`. */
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

describe('bench : véracité sur le corpus étiqueté', () => {
  it.each(ids)('%s', async (id) => {
    const mod = (await import(`${CASES}${id}.mjs`)) as { base: Files; head: Files; expected: Expected };
    const { report } = await makeReport(mod.base, mod.head);
    const findings = SPECTRA.flatMap((s) => report[s].findings);
    const score = scoreCase(findings, report.summary.risk.level, mod.expected);
    results[id] = { ...score, tags: mod.expected.tags, found: findings.map((f) => `${f.severity}:${f.id}`) };
    if (process.env.BENCH_UPDATE) return;

    // Cliquet : un cas absent de la baseline doit être parfait ; un cas connu ne doit pas régresser.
    const ref = baseline[id] ?? { missed: [], falsePositives: [], overBudget: 0, levelGap: 0 };
    expect(score.missed.filter((p) => !ref.missed.includes(p)), 'constats attendus manquants').toEqual([]);
    expect(score.falsePositives.length, `faux positifs : ${score.falsePositives.join(', ')}`).toBeLessThanOrEqual(ref.falsePositives.length);
    expect(score.overBudget, `${score.findings} constats, budget de bruit dépassé`).toBeLessThanOrEqual(ref.overBudget);
    expect(score.levelGap, 'niveau de risque mal calibré').toBeLessThanOrEqual(ref.levelGap);
  });

  it('les motifs reconnaissent sévérité et joker', () => {
    expect(matcher('db.drop:*').test('critical:db.drop:users')).toBe(true);
    expect(matcher('warning:db.*').test('critical:db.drop:users')).toBe(false);
    expect(matcher('api.x:app/[id]/route.ts').test('info:api.x:app/[id]/route.ts')).toBe(true);
  });
});

afterAll(() => {
  if (Object.keys(results).length !== ids.length) return; // exécution partielle (filtre) : rien à écrire
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}bench.json`, JSON.stringify(results, null, 2) + '\n');
  writeFileSync(`${OUT}bench.md`, summarize(results));
  if (process.env.BENCH_UPDATE) {
    const cases = Object.fromEntries(Object.entries(results).map(([id, { tags, found, ...s }]) => [id, s]));
    writeFileSync(BASELINE, JSON.stringify({ cases }, null, 2) + '\n');
  }
});

/** Tableau Markdown par persona et par technologie : rappel, faux positifs, dépassements du budget de bruit. */
function summarize(all: typeof results): string {
  const rows = (axis: 'persona' | 'tech') => {
    const groups = new Map<string, CaseScore[]>();
    for (const r of Object.values(all)) for (const t of r.tags[axis]) groups.set(t, [...(groups.get(t) ?? []), r]);
    return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([t, rs]) => {
      const must = rs.reduce((n, r) => n + r.must, 0);
      const missed = rs.reduce((n, r) => n + r.missed.length, 0);
      const recall = must ? `${Math.round((100 * (must - missed)) / must)} %` : '—';
      const sum = (k: 'overBudget' | 'levelGap') => rs.reduce((n, r) => n + r[k], 0);
      return `| ${axis} | ${t} | ${rs.length} | ${recall} | ${rs.reduce((n, r) => n + r.falsePositives.length, 0)} | ${sum('overBudget')} | ${sum('levelGap')} |`;
    });
  };
  return [
    '### Bench DiffBoard — véracité',
    '',
    '| Axe | Étiquette | Cas | Rappel | Faux positifs | Bruit hors budget | Écart de niveau |',
    '|---|---|--:|--:|--:|--:|--:|',
    ...rows('persona'),
    ...rows('tech'),
    '',
  ].join('\n');
}
