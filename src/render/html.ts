import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Report } from '../types/index.js';

const MARKER = '__DIFFBOARD_DATA__';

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

/** Injecte le rapport dans le viewer compilé : un seul fichier HTML, sans dépendance réseau. */
export function renderHtml(report: Report, template = readFileSync(templatePath(), 'utf8')): string {
  if (!template.includes(MARKER)) throw new Error('Gabarit du viewer invalide (marqueur de données absent).');
  // `<` échappé : impossible de fermer la balise <script> depuis les données.
  const json = JSON.stringify(report).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const title = `${report.pr?.number ? `#${report.pr.number} ` : ''}${report.pr?.title ?? report.head.subject ?? report.repo.name} · DiffBoard`;
  return template.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`).replace(MARKER, () => json);
}
