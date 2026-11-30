import type { FileKind, GuideGroup, RiskLevel, Severity } from '../../src/types/index.js';

export const KIND_LABEL: Record<FileKind, string> = {
  source: 'Source', test: 'Test', style: 'Style', migration: 'Migration', schema: 'Schéma', config: 'Config', ci: 'CI',
  infra: 'Infra', docs: 'Docs', i18n: 'Traductions', lockfile: 'Lockfile', generated: 'Généré', asset: 'Asset',
};

export const STATUS_LABEL: Record<string, string> = {
  added: 'Ajouté', modified: 'Modifié', deleted: 'Supprimé', renamed: 'Renommé', impacted: 'Impacté', unchanged: 'Inchangé',
  removed: 'Retiré', dropped: 'Supprimée', changed: 'Modifié', upgraded: 'Mis à jour', downgraded: 'Rétrogradé',
};

export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critique', warning: 'Attention', info: 'Info' };

export const RISK_LABEL: Record<RiskLevel, string> = { low: 'Faible', medium: 'Modéré', high: 'Élevé', critical: 'Critique' };

export const GROUP_LABEL: Record<GuideGroup, { title: string; hint: string }> = {
  contracts: { title: 'Contrats & données', hint: 'Schémas, migrations, API, dépendances : ils définissent le comportement.' },
  core: { title: 'Cœur', hint: 'Logique métier et services, triés par nombre de dépendants.' },
  interface: { title: 'Interface', hint: 'Composants, pages et styles.' },
  config: { title: 'Config & infra', hint: 'CI/CD, déploiement, configuration.' },
  tests: { title: 'Tests', hint: "Pour valider l'intention des changements." },
  docs: { title: 'Documentation', hint: '' },
  skim: { title: 'À survoler', hint: 'Lockfiles, fichiers générés, formatage, renommages : rien à relire ligne à ligne.' },
};

const nf = new Intl.NumberFormat('fr-FR');
export const fmt = (n: number) => nf.format(n);
export const pct = (n: number) => `${Math.round(n * 100)} %`;
export const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n > 1 ? many : one}`;

export function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

export function splitPath(p: string): { dir: string; name: string } {
  const i = p.lastIndexOf('/');
  return i < 0 ? { dir: '', name: p } : { dir: p.slice(0, i + 1), name: p.slice(i + 1) };
}
