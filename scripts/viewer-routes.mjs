#!/usr/bin/env node
// Mockups to capture for a DiffBoard PR: one route per touched viewer sheet, rendered alone
// (`?section=`) on the dataset that fills it (web shop, or Terraform AWS monorepo for infra).
//   node scripts/viewer-routes.mjs <report.json>   → /viewer/?section=overview,/viewer/aws/?section=cloud
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SECTIONS = ['overview', 'guide', 'architecture', 'ui', 'database', 'api', 'dependencies', 'infra', 'cloud', 'security', 'tests', 'files'];
const AWS = new Set(['infra', 'cloud']);

/** Sheets that a modified file can change on screen. */
export function sectionsOf(file) {
  const m = /^(?:viewer\/src\/tabs|src\/analyzers|src\/types)\/([A-Za-z]+)/.exec(file);
  const name = m?.[1].toLowerCase();
  if (name && SECTIONS.includes(name)) return name === 'infra' ? ['infra', 'cloud'] : [name];
  // Shared base of the viewer or the report: the overview is enough to show the effect.
  if (/^viewer\/(src\/(app|main|format|lens|intent|router)\.tsx?|src\/components\/|src\/styles\.css|index\.html)|^src\/(summary|report|i18n)\.ts$/.test(file)) return ['overview'];
  return [];
}

export function viewerRoutes(files) {
  const sections = new Set(files.flatMap((f) => sectionsOf(f.path ?? f)));
  return SECTIONS.filter((s) => sections.has(s)).map((s) => `/viewer/${AWS.has(s) ? 'aws/' : ''}?section=${s}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(viewerRoutes(JSON.parse(readFileSync(process.argv[2], 'utf8')).files).join(','));
}
