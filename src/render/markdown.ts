import { formatNumber as nf, tr } from '../i18n.js';
import { allFindings } from '../summary.js';
import { SPECTRA, type Report, type RiskLevel, type Severity, type Spectrum } from '../types/index.js';

export const COMMENT_MARKER = '<!-- diffboard:summary -->';
const FEEDBACK_URL = 'https://github.com/steve-magne/DiffBoard/issues/new?template=faux-positif.yml';

const spectrumLabel = (s: Spectrum) =>
  ({
    architecture: 'Architecture',
    ui: tr('Interface', 'UI'),
    database: tr('Base de données', 'Database'),
    api: tr('API & contrats', 'API & contracts'),
    dependencies: tr('Dépendances', 'Dependencies'),
    infra: 'Infra & config',
    security: tr('Sécurité', 'Security'),
    tests: 'Tests',
  })[s];

const risk = (l: RiskLevel) =>
  ({ low: tr('🟢 Faible', '🟢 Low'), medium: tr('🔵 Modéré', '🔵 Medium'), high: tr('🟠 Élevé', '🟠 High'), critical: tr('🔴 Critique', '🔴 Critical') })[l];
const SEV: Record<Severity | 'none', string> = { critical: '🔴', warning: '🟠', info: '🔵', none: '⚪' };

const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
/** Page d'une exécution GitHub Actions (rapport joint en artefact). */
const RUN_PAGE = /\/actions\/runs\/\d+\/?$/;

/** Commentaire de PR compact : risque, spectres touchés, points d'attention, ordre de lecture, lien. */
export function renderMarkdown(report: Report, reportUrl?: string): string {
  const s = report.summary;
  const lines: string[] = [COMMENT_MARKER, tr('### 🧭 DiffBoard — synthèse d’impact', '### 🧭 DiffBoard — impact summary'), ''];
  const skipPct = s.additions + s.deletions ? Math.round((s.skippableLines / (s.additions + s.deletions)) * 100) : 0;
  lines.push(
    `**${tr('Risque', 'Risk')} ${risk(s.risk.level)} · ${s.risk.score}/100** — ${nf(s.files)} ${tr('fichiers', 'files')} · +${nf(s.additions)} −${nf(s.deletions)} · ${s.modulesTouched} modules` +
      (s.reviewMinutes ? tr(` · ⏱ ~${s.reviewMinutes} min de revue`, ` · ⏱ ~${s.reviewMinutes} min review`) : '') +
      (skipPct ? tr(` · ${skipPct} % du diff à survoler`, ` · ${skipPct}% of the diff to skim`) : ''),
    '',
  );
  // Mode artefact : l'URL est la page de l'exécution GitHub, qui n'héberge pas le rapport (pas de liens profonds).
  const runPage = !!reportUrl && RUN_PAGE.test(reportUrl);
  if (reportUrl) {
    lines.push(runPage
      ? tr(`[**→ Rapport interactif**](${reportUrl}) : artefact de l’exécution, à télécharger puis ouvrir (\`index.html\`)`, `[**→ Interactive report**](${reportUrl}): run artifact, download then open (\`index.html\`)`)
      : tr(`[**→ Ouvrir le rapport interactif**](${reportUrl})`, `[**→ Open the interactive report**](${reportUrl})`), '');
  }

  const touched = SPECTRA.filter((sp) => s.spectra[sp].touched);
  if (touched.length) {
    lines.push(tr('| | Spectre | Synthèse |', '| | Spectrum | Summary |'), '|:-:|---|---|');
    for (const sp of touched) {
      const st = s.spectra[sp];
      const link = reportUrl && !runPage ? `[${spectrumLabel(sp)}](${reportUrl}#/${sp})` : spectrumLabel(sp);
      lines.push(`| ${SEV[st.severity]} | ${link} | ${cell(st.headline)} |`);
    }
    lines.push('');
  }

  const cloud = report.infra.cloud;
  if (cloud?.resources.length) {
    const services = new Map<string, Record<string, number>>();
    for (const x of cloud.resources) {
      if (x.provider === 'module') continue; // appels de modules : résumés par la ligne « Stacks »
      const row = services.get(x.service) ?? {};
      row[x.change] = (row[x.change] ?? 0) + 1;
      services.set(x.service, row);
    }
    const roots = cloud.stacks.filter((st) => st.root);
    lines.push(
      `<details><summary><b>${tr('Architecture cloud (Terraform)', 'Cloud architecture (Terraform)')}</b> — ${tr(`${services.size} service(s) · ${roots.length} stack(s) à appliquer`, `${services.size} service(s) · ${roots.length} stack(s) to apply`)}</summary>`,
      '',
      tr('| Service | Ajoutées | Modifiées | Détruites | Impactées |', '| Service | Added | Changed | Destroyed | Impacted |'),
      '|---|:-:|:-:|:-:|:-:|',
    );
    const n = (v?: number) => (v ? nf(v) : '·');
    for (const [name, c] of [...services].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      lines.push(`| ${cell(name)} | ${n(c.added)} | ${n((c.modified ?? 0) + (c.renamed ?? 0))} | ${n(c.removed)} | ${n(c.impacted)} |`);
    }
    if (roots.length) lines.push('', `${tr('Stacks :', 'Stacks:')} ${roots.map((st) => code(st.dir) + (st.via.length ? ` (via ${st.via.join(', ')})` : '')).join(' · ')}`);
    lines.push('', '</details>', '');
  }

  const important = allFindings(report).filter((f) => f.severity !== 'info');
  if (important.length) {
    const sorted = [...important].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
    lines.push(`<details${sorted.some((f) => f.severity === 'critical') ? ' open' : ''}><summary><b>${tr('Points d’attention', 'Points of attention')} (${important.length})</b></summary>`, '');
    for (const f of sorted.slice(0, 15)) {
      lines.push(`- ${SEV[f.severity]} **${f.title}**${f.file ? ` — ${code(f.file + (f.line ? `:${f.line}` : ''))}` : ''}`);
    }
    if (sorted.length > 15) lines.push(tr(`- … et ${sorted.length - 15} autres dans le rapport`, `- … and ${sorted.length - 15} more in the report`));
    lines.push('', '</details>', '');
  }

  const guide = report.guide.filter((g) => g.group !== 'skim').slice(0, 6);
  if (guide.length) {
    lines.push(`<details><summary><b>${tr('Par où commencer la revue', 'Where to start the review')}</b></summary>`, '');
    guide.forEach((g, i) => lines.push(`${i + 1}. ${code(g.path)}${g.reasons.length ? ` — ${g.reasons.slice(0, 2).join(' · ')}` : ''}`));
    const skim = report.guide.filter((g) => g.group === 'skim').length;
    if (skim) lines.push('', tr(`_${skim} fichier(s) à simplement survoler (lockfiles, générés, formatage)._`, `_${skim} file(s) to simply skim (lockfiles, generated, formatting)._`));
    lines.push('', '</details>', '');
  }

  lines.push(
    `<sub>DiffBoard ${report.tool.version} · ${tr('analyse 100 % déterministe, sans LLM', '100% deterministic analysis, no LLM')} · ${code(report.base.shortSha)} → ${code(report.head.shortSha)} · [${tr('Signaler un faux positif', 'Report a false positive')}](${FEEDBACK_URL})</sub>`,
  );
  return lines.join('\n') + '\n';
}
