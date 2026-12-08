#!/usr/bin/env node
// Maquettes à capturer pour une PR de DiffBoard : une route par planche du viewer touchée, rendue seule
// (`?section=`) sur le jeu de données qui la remplit (boutique web, ou monorepo Terraform AWS pour l'infra).
//   node scripts/viewer-routes.mjs <rapport.json>   → /viewer/?section=overview,/viewer/aws/?section=cloud
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SECTIONS = ['overview', 'guide', 'architecture', 'ui', 'database', 'api', 'dependencies', 'infra', 'cloud', 'security', 'tests', 'files'];
const AWS = new Set(['infra', 'cloud']);

/** Planches qu'un fichier modifié peut changer à l'écran. */
export function sectionsOf(file) {
  const m = /^(?:viewer\/src\/tabs|src\/analyzers|src\/types)\/([A-Za-z]+)/.exec(file);
  const name = m?.[1].toLowerCase();
  if (name && SECTIONS.includes(name)) return name === 'infra' ? ['infra', 'cloud'] : [name];
  // Socle commun du viewer ou du rapport : la vue d'ensemble suffit à montrer l'effet.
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
