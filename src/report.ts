import { readFileSync } from 'node:fs';
import { analyzeApi } from './analyzers/api.js';
import { analyzeArchitecture } from './analyzers/architecture.js';
import { analyzeDatabase } from './analyzers/database.js';
import { analyzeDependencies } from './analyzers/dependencies.js';
import { analyzeInfra } from './analyzers/infra.js';
import { analyzeSecurity, isEnvFile, isEnvTemplate, redact } from './analyzers/security.js';
import { analyzeTests } from './analyzers/tests.js';
import { analyzeUi } from './analyzers/ui.js';
import { finding, sortFindings } from './analyzers/util.js';
import { buildContext, type AnalysisContext, type BuildOptions } from './context.js';
import { truncateHunks } from './diff.js';
import { repoName } from './git.js';
import { getLang, tr } from './i18n.js';
import type { Config } from './map/project.js';
import { buildGuide, summarize } from './summary.js';
import { REPORT_VERSION, SPECTRA, type FileChange, type Report, type Spectrum } from './types/index.js';

export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const EMPTY: { [S in Spectrum]: () => Report[S] } = {
  architecture: () => ({ layers: [], modules: [], edges: [], fileGraph: { nodes: [], edges: [] }, blastRadius: [], newCycles: [], findings: [] }),
  ui: () => ({ frameworks: [], routes: [], components: [], styles: [], screenshots: [], findings: [] }),
  database: () => ({ engines: [], dialect: 'unknown', migrations: [], schemas: [], tables: [], usages: [], findings: [] }),
  api: () => ({ specs: [], endpoints: [], publicApi: [], findings: [] }),
  dependencies: () => ({ manifests: [], lockfiles: [], findings: [] }),
  infra: () => ({ items: [], envVars: [], findings: [] }),
  security: () => ({ sensitiveFiles: [], signals: [], findings: [] }),
  tests: () => ({ changedTests: [], untested: [], ratio: 0, disabled: [], findings: [] }),
};

/** Ligne `CLÉ=valeur` (ou `CLÉ: valeur`, `export CLÉ=…`, commentée ou non) d'un fichier .env. */
const ENV_ASSIGN = /^(\s*(?:#\s*)?(?:export\s+)?[\w.-]+\s*(?:=\s*|:\s+))(.*)$/;

/** Fichier .env réel : aucune valeur n'est recopiée (`CLÉ=****`), même sans motif de secret reconnu. */
function maskEnvLine(text: string): string {
  const m = ENV_ASSIGN.exec(text);
  if (m) return m[2].trim() ? `${m[1]}****` : text;
  const t = text.trim();
  // Commentaire ou ligne vide : gardé (secrets reconnus masqués) ; suite d'une valeur sur plusieurs lignes : masquée.
  return !t || t.startsWith('#') ? redact(text) : '****';
}

/**
 * Copie de `ctx.files` sérialisée dans le rapport. Les analyseurs ont lu les hunks complets ; ici seulement :
 * - plafond `limits.*` (par fichier, 200 lignes pour un fichier à survoler qui n'est pas du code, et budget global) ;
 * - secrets masqués dans chaque ligne et chaque en-tête de hunk (`redact`), valeurs d'un .env réel remplacées.
 */
export function reportFiles(files: FileChange[], limits: Config['limits']): FileChange[] {
  let budget = limits.maxDiffLines;
  return files.map((f) => {
    const hunks = f.hunks.map((h) => ({ ...h }));
    const out: FileChange = { ...f, hunks };
    const perFile = f.skippable && f.kind !== 'source' ? Math.min(200, limits.maxDiffLinesPerFile) : limits.maxDiffLinesPerFile;
    if (truncateHunks(hunks, Math.max(0, Math.min(perFile, budget)))) out.truncated = true;
    budget -= hunks.reduce((n, h) => n + h.lines.length, 0);
    const hide = isEnvFile(f.path) && !isEnvTemplate(f.path) ? maskEnvLine : redact;
    for (const h of hunks) {
      h.header = hide(h.header);
      h.lines = h.lines.map((l) => ({ ...l, text: hide(l.text) }));
    }
    return out;
  });
}

/** Un analyseur défaillant ne fait pas échouer le rapport : spectre vide + constat explicite. */
async function safe<S extends Spectrum>(spectrum: S, analyze: (ctx: AnalysisContext) => Promise<Report[S]>, ctx: AnalysisContext): Promise<Report[S]> {
  try {
    return await analyze(ctx);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (process.env.DIFFBOARD_DEBUG) console.error(err);
    const result = EMPTY[spectrum]();
    result.findings.push(finding(spectrum, 'warning', 'analyzer-error', tr(`Analyse « ${spectrum} » impossible`, `“${spectrum}” analysis failed`), { detail: `${message}\n${tr('Ce spectre est incomplet ; signalez le problème avec DIFFBOARD_DEBUG=1.', 'This spectrum is incomplete; report the problem with DIFFBOARD_DEBUG=1.')}` }));
    return result;
  }
}

export async function buildReport(options: BuildOptions): Promise<{ report: Report; ctx: AnalysisContext }> {
  const ctx = buildContext(options);
  const [architecture, ui, database, api, dependencies, infra, security, tests] = await Promise.all([
    safe('architecture', analyzeArchitecture, ctx),
    safe('ui', analyzeUi, ctx),
    safe('database', analyzeDatabase, ctx),
    safe('api', analyzeApi, ctx),
    safe('dependencies', analyzeDependencies, ctx),
    safe('infra', analyzeInfra, ctx),
    safe('security', analyzeSecurity, ctx),
    safe('tests', analyzeTests, ctx),
  ]);
  const results = { architecture, ui, database, api, dependencies, infra, security, tests };
  for (const s of SPECTRA) results[s].findings = sortFindings(results[s].findings);

  const report: Report = {
    version: REPORT_VERSION,
    tool: { name: 'diffboard', version: VERSION },
    lang: getLang(),
    generatedAt: ctx.head.date,
    repo: repoName(ctx.root),
    project: ctx.map.project,
    map: { source: ctx.mapSource, modules: ctx.map.modules.length, layers: ctx.map.layers.length },
    pr: options.pr,
    base: ctx.base,
    head: ctx.head,
    commits: ctx.commits,
    summary: summarize(ctx, results),
    guide: buildGuide(ctx, results),
    files: reportFiles(ctx.files, ctx.config.limits),
    ...results,
  };
  return { report, ctx };
}
