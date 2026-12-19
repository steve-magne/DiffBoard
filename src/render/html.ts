import { tr } from '../i18n.js';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Report } from '../types/index.js';

const MARKER = '__DIFFBOARD_DATA__';
// The exact data tag: a PR title containing the marker must not receive the JSON.
const DATA_TAG = `>${MARKER}</script>`;

function templatePath(): string {
  const candidates = [
    new URL('../viewer/index.html', import.meta.url), // dist/render → dist/viewer
    new URL('../../dist/viewer/index.html', import.meta.url), // src/render (tsx) → dist/viewer
  ].map((u) => fileURLToPath(u));
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Viewer introuvable : lancez `npm run build:viewer`.');
  return found;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Injects the report into the compiled viewer: a single HTML file, without network dependency. */
export function renderHtml(report: Report, template = readFileSync(templatePath(), 'utf8')): string {
  if (!template.includes(DATA_TAG)) throw new Error(tr('Gabarit du viewer invalide (marqueur de données absent).', 'Invalid viewer template (data marker missing).'));
  // `<` escaped: impossible to close the <script> tag from the data.
  const json = JSON.stringify(report).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const title = `${report.pr?.number ? `#${report.pr.number} ` : ''}${report.pr?.title ?? report.head.subject ?? report.repo.name} · DiffBoard`;
  // Data first (the JSON contains no `<`, so it cannot provide a <title>), then the title.
  // Function replacements: no `$&` or `$'` pattern of the title or data is interpreted.
  // `<html lang>`: the viewer reads the language there before evaluating its labels (module constants).
  return template
    .replace(DATA_TAG, () => `>${json}</script>`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
    .replace(/<html lang="[a-z]+">/, `<html lang="${report.lang ?? 'en'}">`);
}
