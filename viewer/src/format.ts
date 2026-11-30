import { formatNumber, getLang, tr } from '../../src/i18n.js';
import type { FileKind, GuideGroup, RiskLevel, Severity } from '../../src/types/index.js';

export const KIND_LABEL: Record<FileKind, string> = {
  source: 'Source', test: 'Test', style: 'Style', migration: 'Migration', schema: tr('Schéma', 'Schema'), config: 'Config', ci: 'CI',
  infra: 'Infra', docs: 'Docs', i18n: tr('Traductions', 'Translations'), lockfile: 'Lockfile', generated: tr('Généré', 'Generated'), asset: 'Asset',
};

export const STATUS_LABEL: Record<string, string> = {
  added: tr('Ajouté', 'Added'), modified: tr('Modifié', 'Modified'), deleted: tr('Supprimé', 'Deleted'), renamed: tr('Renommé', 'Renamed'),
  impacted: tr('Impacté', 'Impacted'), unchanged: tr('Inchangé', 'Unchanged'), removed: tr('Retiré', 'Removed'), dropped: tr('Supprimée', 'Dropped'),
  changed: tr('Modifié', 'Changed'), upgraded: tr('Mis à jour', 'Upgraded'), downgraded: tr('Rétrogradé', 'Downgraded'),
};

export const SEVERITY_LABEL: Record<Severity, string> = { critical: tr('Critique', 'Critical'), warning: tr('Attention', 'Warning'), info: 'Info' };

export const RISK_LABEL: Record<RiskLevel, string> = { low: tr('Faible', 'Low'), medium: tr('Modéré', 'Medium'), high: tr('Élevé', 'High'), critical: tr('Critique', 'Critical') };

export const GROUP_LABEL: Record<GuideGroup, { title: string; hint: string }> = {
  contracts: { title: tr('Contrats & données', 'Contracts & data'), hint: tr('Schémas, migrations, API, dépendances : ils définissent le comportement.', 'Schemas, migrations, APIs, dependencies: they define the behavior.') },
  core: { title: tr('Cœur', 'Core'), hint: tr('Logique métier et services, triés par nombre de dépendants.', 'Business logic and services, sorted by number of dependents.') },
  interface: { title: tr('Interface', 'UI'), hint: tr('Composants, pages et styles.', 'Components, pages and styles.') },
  config: { title: 'Config & infra', hint: tr('CI/CD, déploiement, configuration.', 'CI/CD, deployment, configuration.') },
  tests: { title: 'Tests', hint: tr("Pour valider l'intention des changements.", 'To validate the intent of the changes.') },
  docs: { title: 'Documentation', hint: '' },
  skim: { title: tr('À survoler', 'To skim'), hint: tr('Lockfiles, fichiers générés, formatage, renommages : rien à relire ligne à ligne.', 'Lockfiles, generated files, formatting, renames: nothing to review line by line.') },
};

export const fmt = formatNumber;
export const pct = (n: number) => tr(`${Math.round(n * 100)} %`, `${Math.round(n * 100)}%`);
/** `n élément(s)` dans la langue du rapport (pluriel régulier par défaut : + « s »). */
export const plural = (n: number, fr: string, en: string, frMany = `${fr}s`, enMany = `${en}s`) => `${fmt(n)} ${n > 1 || (n === 0 && getLang() === 'en') ? tr(frMany, enMany) : tr(fr, en)}`;

export function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(tr('fr-FR', 'en-US'), { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export function splitPath(p: string): { dir: string; name: string } {
  const i = p.lastIndexOf('/');
  return i < 0 ? { dir: '', name: p } : { dir: p.slice(0, i + 1), name: p.slice(i + 1) };
}
