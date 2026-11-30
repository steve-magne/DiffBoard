import picomatch from 'picomatch';
import { cmp } from './analyzers/util.js';
import type { AnalysisContext } from './context.js';
import { transitiveDependents } from './graph/imports.js';
import { guessLayer } from './map/detect.js';
import { UNMAPPED_PREFIX } from './map/project.js';
import {
  SPECTRA, type FileChange, type FileKind, type Finding, type GuideGroup, type GuideItem, type KindStats, type Report, type Risk,
  type RiskFactor, type Severity, type Spectrum, type SpectrumStatus, type Summary,
} from './types/index.js';

type Results = Pick<Report, Spectrum>;

const RANK: Record<Severity | 'none', number> = { critical: 3, warning: 2, info: 1, none: 0 };
const maxSeverity = (list: Finding[]): Severity | 'none' =>
  list.reduce<Severity | 'none'>((acc, f) => (RANK[f.severity] > RANK[acc] ? f.severity : acc), 'none');

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

export function allFindings(results: Results): Finding[] {
  return SPECTRA.flatMap((s) => results[s].findings);
}

export function layerOf(ctx: AnalysisContext, moduleId: string): string {
  const mod = ctx.map.modules.find((m) => m.id === moduleId);
  if (mod?.layer) return mod.layer;
  return guessLayer(moduleId.startsWith(UNMAPPED_PREFIX) ? moduleId.slice(1) : moduleId);
}

export function reviewable(f: FileChange): boolean {
  return !f.skippable && f.kind !== 'asset' && !f.binary;
}

function headline(s: Spectrum, r: Results): { touched: boolean; headline: string } {
  switch (s) {
    case 'architecture': {
      const changed = r.architecture.modules.filter((m) => ['added', 'modified', 'deleted'].includes(m.status)).length;
      const impacted = r.architecture.modules.filter((m) => m.status === 'impacted').length;
      const added = r.architecture.edges.filter((e) => e.status === 'added').length;
      const parts = [plural(changed, 'module modifié', 'modules modifiés')];
      if (impacted) parts.push(plural(impacted, 'impacté', 'impactés'));
      if (added) parts.push(plural(added, 'nouvelle dépendance', 'nouvelles dépendances'));
      return { touched: changed > 0, headline: parts.join(', ') };
    }
    case 'ui': {
      const parts: string[] = [];
      if (r.ui.routes.length) parts.push(plural(r.ui.routes.length, 'page impactée', 'pages impactées'));
      if (r.ui.components.length) parts.push(plural(r.ui.components.length, 'composant'));
      if (r.ui.styles.length) parts.push(plural(r.ui.styles.length, 'feuille de style', 'feuilles de style'));
      const shots = r.ui.screenshots.filter((x) => x.status !== 'unchanged').length;
      if (shots) parts.push(plural(shots, 'capture différente', 'captures différentes'));
      return { touched: parts.length > 0, headline: parts.join(', ') || 'Aucun impact visuel détecté' };
    }
    case 'database': {
      const tables = r.database.tables.filter((t) => t.status !== 'unchanged').length;
      // Même logique que l'onglet : une suppression présente dans la migration ET le schéma ORM compte une fois.
      const norm = (x = '') => x.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');
      const destructive = new Set(
        [...r.database.migrations, ...r.database.schemas].flatMap((m) => m.operations).filter((o) => o.destructive).map((o) => `${o.kind}:${norm(o.table)}:${norm(o.column)}`),
      ).size;
      const parts: string[] = [];
      if (r.database.migrations.length) parts.push(plural(r.database.migrations.length, 'migration'));
      if (tables) parts.push(plural(tables, 'table touchée', 'tables touchées'));
      if (destructive) parts.push(plural(destructive, 'opération destructive', 'opérations destructives'));
      return { touched: parts.length > 0, headline: parts.join(', ') || 'Aucun changement de schéma' };
    }
    case 'api': {
      const breaking = r.api.specs.flatMap((x) => x.changes).filter((c) => c.breaking).length;
      const parts: string[] = [];
      if (r.api.endpoints.length) parts.push(plural(r.api.endpoints.length, 'endpoint'));
      if (r.api.specs.length) parts.push(plural(r.api.specs.length, 'contrat', 'contrats'));
      if (r.api.publicApi.length) parts.push(plural(r.api.publicApi.length, 'symbole public', 'symboles publics'));
      if (breaking) parts.push(plural(breaking, 'changement cassant', 'changements cassants'));
      return { touched: parts.length > 0, headline: parts.join(', ') || 'Aucun changement de contrat' };
    }
    case 'dependencies': {
      const changes = r.dependencies.manifests.flatMap((m) => m.changes);
      const count = (k: string) => changes.filter((c) => c.kind === k).length;
      const parts: string[] = [];
      if (count('added')) parts.push(plural(count('added'), 'ajoutée', 'ajoutées'));
      if (count('removed')) parts.push(plural(count('removed'), 'retirée', 'retirées'));
      const up = count('upgraded') + count('downgraded') + count('changed');
      if (up) parts.push(plural(up, 'version modifiée', 'versions modifiées'));
      return { touched: changes.length > 0 || r.dependencies.lockfiles.length > 0, headline: parts.join(', ') || (r.dependencies.lockfiles.length ? 'Lockfile régénéré' : 'Aucune dépendance modifiée') };
    }
    case 'infra': {
      const parts: string[] = [];
      if (r.infra.items.length) parts.push(plural(r.infra.items.length, 'fichier'));
      const vars = new Set(r.infra.envVars.map((v) => v.name)).size;
      if (vars) parts.push(plural(vars, "variable d'environnement", "variables d'environnement"));
      return { touched: parts.length > 0, headline: parts.join(', ') || 'Aucun changement d\'infra' };
    }
    case 'security': {
      const n = r.security.findings.filter((f) => f.severity !== 'info').length;
      return {
        touched: r.security.findings.length > 0 || r.security.sensitiveFiles.length > 0,
        headline: n ? plural(n, 'point de vigilance', 'points de vigilance') : r.security.sensitiveFiles.length ? plural(r.security.sensitiveFiles.length, 'fichier sensible', 'fichiers sensibles') : 'Rien à signaler',
      };
    }
    case 'tests': {
      const parts: string[] = [];
      if (r.tests.changedTests.length) parts.push(plural(r.tests.changedTests.length, 'fichier de test', 'fichiers de test'));
      if (r.tests.untested.length) parts.push(plural(r.tests.untested.length, 'source sans test', 'sources sans test'));
      return { touched: parts.length > 0, headline: parts.join(', ') || 'Aucun test concerné' };
    }
  }
}

export function computeRisk(ctx: AnalysisContext, results: Results): Risk {
  const factors: RiskFactor[] = [];
  const add = (id: string, label: string, points: number, detail: string) => {
    if (points > 0) factors.push({ id, label, points: Math.round(points), detail });
  };
  const files = ctx.files.filter(reviewable);
  const lines = files.reduce((n, f) => n + f.additions + f.deletions, 0);
  add('size', 'Taille du diff', Math.min(20, 6 * Math.log2(1 + lines / 50)), `${lines} lignes à relire sur ${files.length} fichiers`);

  const modules = new Set(files.map((f) => f.module));
  add('spread', 'Étendue', Math.min(10, (modules.size - 1) * 2), `${modules.size} modules touchés`);

  const criticalGlobs = ctx.map.critical.length ? picomatch(ctx.map.critical, { dot: true }) : () => false;
  const criticalModules = new Set(ctx.map.modules.filter((m) => m.critical).map((m) => m.id));
  const criticalFiles = ctx.files.filter((f) => !f.skippable && (criticalModules.has(f.module) || criticalGlobs(f.path)));
  if (criticalFiles.length) {
    const names = [...new Set(criticalFiles.map((f) => ctx.map.modules.find((m) => m.id === f.module)?.name ?? f.module))];
    add('critical', 'Zones critiques', Math.min(20, 15 + (criticalFiles.length - 1) * 2), `${names.join(', ')} (${plural(criticalFiles.length, 'fichier')})`);
  }

  const findings = allFindings(results);
  const crit = findings.filter((f) => f.severity === 'critical').length;
  const warn = findings.filter((f) => f.severity === 'warning').length;
  add('critical-findings', 'Constats critiques', Math.min(35, crit * 10), plural(crit, 'constat critique', 'constats critiques'));
  add('warnings', 'Avertissements', Math.min(15, warn * 3), plural(warn, 'avertissement'));

  const src = files.filter((f) => f.kind === 'source');
  let maxDeps = 0;
  let maxFile = '';
  for (const f of src) {
    const n = transitiveDependents(ctx.graph.head, [f.path], 500).size;
    if (n > maxDeps) [maxDeps, maxFile] = [n, f.path];
  }
  add('blast', "Rayon d'impact", Math.min(10, 3 * Math.log2(1 + maxDeps / 5)), maxDeps ? `${maxFile} est utilisé (transitivement) par ${plural(maxDeps, 'fichier')}` : '');

  const srcAdded = src.reduce((n, f) => n + f.additions, 0);
  const untestedAdded = results.tests.untested.reduce((n, u) => n + u.additions, 0);
  if (srcAdded > 20) add('untested', 'Code non testé', 10 * Math.min(1, untestedAdded / srcAdded), `${untestedAdded} / ${srcAdded} lignes de source ajoutées sans test associé`);

  const score = Math.min(100, factors.reduce((n, f) => n + f.points, 0));
  const t = ctx.config.risk.thresholds;
  const level = score >= t.critical ? 'critical' : score >= t.high ? 'high' : score >= t.medium ? 'medium' : 'low';
  factors.sort((a, b) => b.points - a.points || cmp(a.id, b.id));
  return { score, level, factors };
}

export function summarize(ctx: AnalysisContext, results: Results): Summary {
  const byKind: Partial<Record<FileKind, KindStats>> = {};
  for (const f of ctx.files) {
    const k = (byKind[f.kind] ??= { files: 0, additions: 0, deletions: 0 });
    k.files++;
    k.additions += f.additions;
    k.deletions += f.deletions;
  }
  const skippable = ctx.files.filter((f) => f.skippable);
  const toReview = ctx.files.filter(reviewable);
  const reviewLines = toReview.reduce((n, f) => n + f.additions + f.deletions, 0);
  const spectra = {} as Record<Spectrum, SpectrumStatus>;
  for (const s of SPECTRA) {
    const { touched, headline: text } = headline(s, results);
    const list = results[s].findings;
    spectra[s] = { touched: touched || list.length > 0, severity: maxSeverity(list), count: list.length, headline: text };
  }
  return {
    files: ctx.files.length,
    additions: ctx.files.reduce((n, f) => n + f.additions, 0),
    deletions: ctx.files.reduce((n, f) => n + f.deletions, 0),
    modulesTouched: new Set(ctx.files.map((f) => f.module)).size,
    skippableLines: skippable.reduce((n, f) => n + f.additions + f.deletions, 0),
    skippableFiles: skippable.length,
    reviewMinutes: toReview.length ? Math.max(1, Math.round(reviewLines / ctx.config.review.linesPerMinute + toReview.length * 0.5)) : 0,
    byKind,
    risk: computeRisk(ctx, results),
    spectra,
  };
}

const GROUP_ORDER: GuideGroup[] = ['contracts', 'core', 'interface', 'config', 'tests', 'docs', 'skim'];

/** Ordre de lecture suggéré : contrats d'abord, bruit à la fin. */
export function buildGuide(ctx: AnalysisContext, results: Results): GuideItem[] {
  const findings = allFindings(results);
  const specFiles = new Set(results.api.specs.map((s) => s.file));
  const manifestFiles = new Set(results.dependencies.manifests.map((m) => m.file));
  // Export retiré encore importé : c'est un contrat rompu. Signature modifiée : simple raison de relire.
  const removedApi = new Map<string, number>();
  const modifiedApi = new Map<string, number>();
  for (const p of results.api.publicApi) {
    if (p.dependents === 0 || p.change === 'added') continue;
    const map = p.change === 'removed' ? removedApi : modifiedApi;
    map.set(p.file, (map.get(p.file) ?? 0) + 1);
  }
  const criticalModules = new Set(ctx.map.modules.filter((m) => m.critical).map((m) => m.id));

  const items = ctx.files.map((f) => {
    const own = findings.filter((x) => x.file === f.path);
    const dependents = ctx.graph.head.rdeps.get(f.path)?.size ?? ctx.graph.base.rdeps.get(f.path)?.size ?? 0;
    const layer = layerOf(ctx, f.module);
    let group: GuideGroup;
    if (f.skippable || f.kind === 'asset' || f.binary) group = 'skim';
    else if (f.kind === 'migration' || f.kind === 'schema' || specFiles.has(f.path) || manifestFiles.has(f.path) || removedApi.has(f.path)) group = 'contracts';
    else if (f.kind === 'test') group = 'tests';
    else if (f.kind === 'docs') group = 'docs';
    else if (f.kind === 'config' || f.kind === 'ci' || f.kind === 'infra') group = 'config';
    else if (f.kind === 'style' || f.kind === 'i18n' || layer === 'ui') group = 'interface';
    else group = 'core';

    const reasons: string[] = [];
    if (f.skippable) reasons.push(f.skippable);
    for (const x of [...own].sort((a, b) => RANK[b.severity] - RANK[a.severity]).slice(0, 2)) reasons.push(x.title);
    if (removedApi.has(f.path)) reasons.push(plural(removedApi.get(f.path)!, 'export retiré encore importé', 'exports retirés encore importés'));
    if (modifiedApi.has(f.path)) reasons.push(plural(modifiedApi.get(f.path)!, 'signature exportée modifiée', 'signatures exportées modifiées'));
    if (dependents >= 3 && group !== 'skim') reasons.push(`Importé par ${plural(dependents, 'fichier')}`);
    if (criticalModules.has(f.module)) reasons.push('Zone critique');
    if (f.status === 'added' && !f.skippable) reasons.push('Nouveau fichier');
    if (f.status === 'deleted') reasons.push('Fichier supprimé');
    if (f.status === 'renamed' && f.oldPath && !f.skippable) reasons.push(`Renommé depuis ${f.oldPath}`);
    return { f, group, reasons, own, dependents, severity: maxSeverity(own) };
  });

  items.sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
      RANK[b.severity] - RANK[a.severity] ||
      b.dependents - a.dependents ||
      b.f.additions + b.f.deletions - (a.f.additions + a.f.deletions) ||
      cmp(a.f.path, b.f.path),
  );
  return items.map((it, order) => ({ path: it.f.path, group: it.group, order, reasons: it.reasons, findings: it.own.length, severity: it.severity }));
}
