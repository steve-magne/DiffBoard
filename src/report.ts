import { readFileSync } from 'node:fs';
import { analyzeApi } from './analyzers/api.js';
import { analyzeArchitecture } from './analyzers/architecture.js';
import { analyzeDatabase } from './analyzers/database.js';
import { analyzeDependencies } from './analyzers/dependencies.js';
import { analyzeInfra } from './analyzers/infra.js';
import { analyzeSecurity } from './analyzers/security.js';
import { analyzeTests } from './analyzers/tests.js';
import { analyzeUi } from './analyzers/ui.js';
import { finding, sortFindings } from './analyzers/util.js';
import { buildContext, type AnalysisContext, type BuildOptions } from './context.js';
import { repoName } from './git.js';
import { buildGuide, summarize } from './summary.js';
import { REPORT_VERSION, SPECTRA, type Report, type Spectrum } from './types/index.js';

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

/** Un analyseur défaillant ne fait pas échouer le rapport : spectre vide + constat explicite. */
async function safe<S extends Spectrum>(spectrum: S, analyze: (ctx: AnalysisContext) => Promise<Report[S]>, ctx: AnalysisContext): Promise<Report[S]> {
  try {
    return await analyze(ctx);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (process.env.DIFFBOARD_DEBUG) console.error(err);
    const result = EMPTY[spectrum]();
    result.findings.push(finding(spectrum, 'warning', 'analyzer-error', `Analyse « ${spectrum} » impossible`, { detail: `${message}\nCe spectre est incomplet ; signalez le problème avec DIFFBOARD_DEBUG=1.` }));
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
    files: ctx.files,
    ...results,
  };
  return { report, ctx };
}
