import { readFileSync } from 'node:fs';
import { analyzeApi } from './analyzers/api.js';
import { analyzeArchitecture } from './analyzers/architecture.js';
import { analyzeDatabase } from './analyzers/database.js';
import { analyzeDependencies } from './analyzers/dependencies.js';
import { analyzeInfra } from './analyzers/infra.js';
import { analyzeSecurity } from './analyzers/security.js';
import { analyzeTests } from './analyzers/tests.js';
import { analyzeUi } from './analyzers/ui.js';
import { sortFindings } from './analyzers/util.js';
import { buildContext, type AnalysisContext, type BuildOptions } from './context.js';
import { repoName } from './git.js';
import { buildGuide, summarize } from './summary.js';
import { REPORT_VERSION, SPECTRA, type Report } from './types/index.js';

export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export async function buildReport(options: BuildOptions): Promise<{ report: Report; ctx: AnalysisContext }> {
  const ctx = buildContext(options);
  const [architecture, ui, database, api, dependencies, infra, security, tests] = await Promise.all([
    analyzeArchitecture(ctx),
    analyzeUi(ctx),
    analyzeDatabase(ctx),
    analyzeApi(ctx),
    analyzeDependencies(ctx),
    analyzeInfra(ctx),
    analyzeSecurity(ctx),
    analyzeTests(ctx),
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
