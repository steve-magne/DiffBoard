import { allFindings } from '../summary.js';
import { SPECTRA, type Report, type RiskLevel, type Severity, type Spectrum } from '../types/index.js';

export const COMMENT_MARKER = '<!-- diffboard:summary -->';

const SPECTRUM_LABEL: Record<Spectrum, string> = {
  architecture: 'Architecture',
  ui: 'Interface',
  database: 'Base de données',
  api: 'API & contrats',
  dependencies: 'Dépendances',
  infra: 'Infra & config',
  security: 'Sécurité',
  tests: 'Tests',
};

const RISK: Record<RiskLevel, string> = { low: '🟢 Faible', medium: '🔵 Modéré', high: '🟠 Élevé', critical: '🔴 Critique' };
const SEV: Record<Severity | 'none', string> = { critical: '🔴', warning: '🟠', info: '🔵', none: '⚪' };

const nf = new Intl.NumberFormat('fr-FR');
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
/** Page d'une exécution GitHub Actions (rapport joint en artefact). */
const RUN_PAGE = /\/actions\/runs\/\d+\/?$/;

/** Commentaire de PR compact : risque, spectres touchés, points d'attention, ordre de lecture, lien. */
export function renderMarkdown(report: Report, reportUrl?: string): string {
  const s = report.summary;
  const lines: string[] = [COMMENT_MARKER, '### 🧭 DiffBoard — synthèse d’impact', ''];
  const skipPct = s.additions + s.deletions ? Math.round((s.skippableLines / (s.additions + s.deletions)) * 100) : 0;
  lines.push(
    `**Risque ${RISK[s.risk.level]} · ${s.risk.score}/100** — ${nf.format(s.files)} fichiers · +${nf.format(s.additions)} −${nf.format(s.deletions)} · ${s.modulesTouched} modules` +
      (s.reviewMinutes ? ` · ⏱ ~${s.reviewMinutes} min de revue` : '') +
      (skipPct ? ` · ${skipPct} % du diff à survoler` : ''),
    '',
  );
  // Mode artefact : l'URL est la page de l'exécution GitHub, qui n'héberge pas le rapport (pas de liens profonds).
  const runPage = !!reportUrl && RUN_PAGE.test(reportUrl);
  if (reportUrl) {
    lines.push(runPage
      ? `[**→ Rapport interactif**](${reportUrl}) : artefact de l’exécution, à télécharger puis ouvrir (\`index.html\`)`
      : `[**→ Ouvrir le rapport interactif**](${reportUrl})`, '');
  }

  const touched = SPECTRA.filter((sp) => s.spectra[sp].touched);
  if (touched.length) {
    lines.push('| | Spectre | Synthèse |', '|:-:|---|---|');
    for (const sp of touched) {
      const st = s.spectra[sp];
      const link = reportUrl && !runPage ? `[${SPECTRUM_LABEL[sp]}](${reportUrl}#/${sp})` : SPECTRUM_LABEL[sp];
      lines.push(`| ${SEV[st.severity]} | ${link} | ${cell(st.headline)} |`);
    }
    lines.push('');
  }

  const important = allFindings(report).filter((f) => f.severity !== 'info');
  if (important.length) {
    const sorted = [...important].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
    lines.push(`<details${sorted.some((f) => f.severity === 'critical') ? ' open' : ''}><summary><b>Points d’attention (${important.length})</b></summary>`, '');
    for (const f of sorted.slice(0, 15)) {
      lines.push(`- ${SEV[f.severity]} **${f.title}**${f.file ? ` — ${code(f.file + (f.line ? `:${f.line}` : ''))}` : ''}`);
    }
    if (sorted.length > 15) lines.push(`- … et ${sorted.length - 15} autres dans le rapport`);
    lines.push('', '</details>', '');
  }

  const guide = report.guide.filter((g) => g.group !== 'skim').slice(0, 6);
  if (guide.length) {
    lines.push('<details><summary><b>Par où commencer la revue</b></summary>', '');
    guide.forEach((g, i) => lines.push(`${i + 1}. ${code(g.path)}${g.reasons.length ? ` — ${g.reasons.slice(0, 2).join(' · ')}` : ''}`));
    const skim = report.guide.filter((g) => g.group === 'skim').length;
    if (skim) lines.push('', `_${skim} fichier(s) à simplement survoler (lockfiles, générés, formatage)._`);
    lines.push('', '</details>', '');
  }

  lines.push(
    `<sub>DiffBoard ${report.tool.version} · analyse 100 % déterministe, sans LLM · ${code(report.base.shortSha)} → ${code(report.head.shortSha)}</sub>`,
  );
  return lines.join('\n') + '\n';
}
