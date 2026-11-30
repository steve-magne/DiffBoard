import { useMemo } from 'preact/hooks';
import type { EnvVarChange, Finding, InfraCategory, InfraItem, Severity } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Infra.css';
import { tr } from '../../../src/i18n.js';

const CATEGORIES: { id: InfraCategory; label: string; icon: string; hint: string }[] = [
  { id: 'ci', label: 'CI / CD', icon: 'zap', hint: tr('Pipelines, déclencheurs, permissions et étapes.', 'Pipelines, triggers, permissions and steps.') },
  { id: 'docker', label: tr('Conteneurs', 'Containers'), icon: 'layers', hint: tr('Images, ports, utilisateur et commande de démarrage.', 'Images, ports, user and start command.') },
  { id: 'kubernetes', label: 'Kubernetes', icon: 'infra', hint: tr('Ressources, replicas, images et limites.', 'Resources, replicas, images and limits.') },
  { id: 'helm', label: 'Helm', icon: 'infra', hint: tr('Charts et valeurs de déploiement.', 'Charts and deployment values.') },
  { id: 'terraform', label: 'Terraform', icon: 'architecture', hint: tr('Ressources créées, modifiées ou détruites au prochain apply.', 'Resources created, changed or destroyed on the next apply.') },
  { id: 'iac', label: 'Infrastructure as code', icon: 'architecture', hint: tr('Pulumi, CDK, Ansible, Bicep et scripts d’infrastructure.', 'Pulumi, CDK, Ansible, Bicep and infrastructure scripts.') },
  { id: 'serverless', label: tr('Hébergement', 'Hosting'), icon: 'external', hint: 'Vercel, Netlify, Fly.io, Serverless…' },
  { id: 'env', label: tr('Fichiers d’environnement', 'Environment files'), icon: 'key', hint: tr('Variables déclarées dans les fichiers .env*.', 'Variables declared in .env* files.') },
  { id: 'build', label: tr('Build & outillage', 'Build & tooling'), icon: 'commit', hint: tr('Scripts npm, engines, options de compilation.', 'npm scripts, engines, compiler options.') },
  { id: 'config', label: 'Configuration', icon: 'files', hint: tr('Autres fichiers de configuration (YAML, JSON, TOML…).', 'Other configuration files (YAML, JSON, TOML…).') },
];

const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };

type FactKind = 'add' | 'del' | 'mod' | 'neutral';

interface ParsedFact {
  kind: FactKind;
  label: string;
  value?: string;
  before?: string;
  after?: string;
}

/** Découpe un fait « Libellé : avant → après » (« Label: before → after » en anglais) produit par l'analyseur. */
export function parseFact(text: string): ParsedFact {
  const m = /^(.*?)(?: : |: )([\s\S]*)$/.exec(text);
  const label = m ? m[1] : text;
  const value = m ? m[2] : undefined;
  const arrow = value?.indexOf(' → ') ?? -1;
  // « test (jest → vitest run) » : la flèche est entre parenthèses, on garde la valeur entière.
  const split = value !== undefined && arrow > 0 && !value.slice(0, arrow).includes('(');
  const before = split ? value!.slice(0, arrow) : undefined;
  const after = split ? value!.slice(arrow + 3) : undefined;
  // Pas de \b : sans drapeau u, « é » n'est pas un caractère de mot.
  let kind: FactKind = 'neutral';
  const gone = after === '(retiré)' || after === '(removed)';
  if (/^… (et|and) \d+/.test(text)) kind = 'neutral';
  else if (gone || /retiré|supprimé|removed|deleted/i.test(label) || /\((retiré|removed)\)$/.test(value ?? '')) kind = 'del';
  else if (/ajouté|défini|utilisé|added|set|used/i.test(label) || /\((ajouté|added)\)$/.test(value ?? '')) kind = 'add';
  else if (split || /modifié|déplacé|renommé|changed|moved|renamed/i.test(label)) kind = 'mod';
  return { kind, label, value: split ? undefined : value?.replace(/ \((ajouté|retiré|added|removed)\)$/, ''), before, after: gone ? undefined : after };
}

const SIGN: Record<FactKind, string> = { add: '+', del: '−', mod: '~', neutral: '·' };

function Fact({ text }: { text: string }) {
  const f = parseFact(text);
  return (
    <li class={`inf-fact ${f.kind}`}>
      <span class="inf-sign" aria-hidden="true">
        {SIGN[f.kind]}
      </span>
      <span class="inf-label">{f.label}</span>
      {f.value !== undefined && <code class="inf-value">{f.value}</code>}
      {f.before !== undefined && (
        <span class="inf-change">
          <code class="inf-before">{f.before}</code>
          <span class="inf-arrow" aria-label={tr('devient', 'becomes')}>
            →
          </span>
          {f.after !== undefined ? <code class="inf-after">{f.after}</code> : <span class="muted small">{tr('retiré', 'removed')}</span>}
        </span>
      )}
    </li>
  );
}

function ItemRow({ item, findings }: { item: InfraItem; findings: Finding[] }) {
  const worst = findings.reduce<Severity | undefined>((w, f) => (!w || RANK[f.severity] < RANK[w] ? f.severity : w), undefined);
  return (
    <li class="inf-item">
      <div class="inf-item-head">
        <span class="inf-path">
          <FileLink path={item.file} />
        </span>
        <StatusBadge status={item.status} />
        <span class="spacer" />
        {findings.length > 0 && (
          <span class="row inf-item-flags" title={findings.map((f) => f.title).join('\n')}>
            <Count n={findings.length} severity={worst} />
            <span class="muted small">{findings.length > 1 ? tr('constats', 'findings') : tr('constat', 'finding')}</span>
          </span>
        )}
      </div>
      {item.facts.length ? (
        <ul class="inf-facts">
          {item.facts.map((t, i) => (
            <Fact text={t} key={i} />
          ))}
        </ul>
      ) : (
        <p class="muted small inf-nofacts">
          {item.status === 'deleted' ? tr('Fichier supprimé.', 'File deleted.') : tr('Aucun fait structuré extrait : voir le diff du fichier.', 'No structured fact extracted: see the file diff.')}
        </p>
      )}
    </li>
  );
}

interface EnvRow {
  name: string;
  declared: EnvVarChange[];
  read: EnvVarChange[];
}

function envState(row: EnvRow): { cls: string; label: string; title: string } {
  if (row.read.some((v) => v.documented === false)) return { cls: 'warning', label: tr('Non documentée', 'Undocumented'), title: tr('Lue par le code mais absente des modèles .env.example', 'Read by the code but missing from the .env.example templates') };
  if (row.declared.some((v) => v.status === 'removed')) return { cls: 'removed', label: tr('Retirée', 'Removed'), title: tr('Retirée d’un fichier .env*', 'Removed from a .env* file') };
  if (row.declared.some((v) => v.status === 'added')) return { cls: 'info', label: tr('À configurer', 'To configure'), title: tr('À définir dans chaque environnement avant le déploiement', 'To define in every environment before deploying') };
  return { cls: 'ok', label: tr('Documentée', 'Documented'), title: tr('Présente dans un modèle .env.example', 'Present in a .env.example template') };
}

function EnvTable({ vars }: { vars: EnvVarChange[] }) {
  const rows = useMemo(() => {
    const byName = new Map<string, EnvRow>();
    for (const v of vars) {
      const row = byName.get(v.name) ?? { name: v.name, declared: [], read: [] };
      (v.source === 'env' ? row.declared : row.read).push(v);
      byName.set(v.name, row);
    }
    return [...byName.values()];
  }, [vars]);
  return (
    <div class="scroll">
      <table class="table inf-env">
        <thead>
          <tr>
            <th>Variable</th>
            <th>{tr('État', 'Status')}</th>
            <th>{tr('Fichier .env*', '.env* file')}</th>
            <th>{tr('Lue par le code', 'Read by the code')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const state = envState(row);
            return (
              <tr key={row.name}>
                <td>
                  <code class="inf-var">{row.name}</code>
                </td>
                <td>
                  <span class={`badge ${state.cls}`} title={state.title}>
                    {state.label}
                  </span>
                </td>
                <td>
                  {row.declared.length ? (
                    <div class="inf-cell-list">
                      {row.declared.map((v) => (
                        <span class={`inf-decl ${v.status}`} key={v.file} title={v.status === 'added' ? tr('Ajoutée dans ce fichier', 'Added in this file') : tr('Retirée de ce fichier', 'Removed from this file')}>
                          <span class="inf-sign" aria-label={v.status === 'added' ? tr('ajoutée', 'added') : tr('retirée', 'removed')}>
                            {v.status === 'added' ? '+' : '−'}
                          </span>
                          <FileLink path={v.file} line={v.line} />
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span class="muted">—</span>
                  )}
                </td>
                <td>
                  {row.read.length ? (
                    <div class="inf-cell-list">
                      {row.read.map((v) => (
                        <FileLink key={`${v.file}:${v.line}`} path={v.file} line={v.line} />
                      ))}
                    </div>
                  ) : (
                    <span class="muted">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function InfraTab({ report }: TabProps) {
  const { items, envVars, findings } = report.infra;
  const groups = useMemo(() => CATEGORIES.map((c) => ({ ...c, items: items.filter((i) => i.category === c.id) })).filter((g) => g.items.length), [items]);
  // Constats infra + sécurité par fichier : un Dockerfile en root ou un workflow trop permissif se voient ici aussi.
  const byFile = useMemo(() => {
    const map = new Map<string, Finding[]>();
    for (const f of [...findings, ...report.security.findings]) if (f.file) map.set(f.file, [...(map.get(f.file) ?? []), f]);
    return map;
  }, [findings, report.security.findings]);

  const head = (
    <PageHead
      title="Infra & config"
      description={tr(
        'Ce que la PR change dans la façon dont le produit est construit, testé et déployé : CI/CD, conteneurs, Kubernetes, Terraform, variables d’environnement et configuration. Chaque fichier est résumé en faits vérifiables (avant → après).',
        'What the PR changes in how the product is built, tested and deployed: CI/CD, containers, Kubernetes, Terraform, environment variables and configuration. Each file is summarized as verifiable facts (before → after).',
      )}
    />
  );

  if (!items.length && !envVars.length && !findings.length) {
    return (
      <div class="page inf">
        {head}
        <Card>
          <Empty icon="ok" title={tr('Aucun changement d’infrastructure ni de configuration', 'No infrastructure or configuration change')}>
            {tr('Cette PR ne touche ni la CI, ni les conteneurs, ni le déploiement, ni les variables d’environnement.', 'This PR touches neither CI, containers, deployment nor environment variables.')}
          </Empty>
        </Card>
      </div>
    );
  }

  const added = new Set(envVars.filter((v) => v.status === 'added').map((v) => v.name)).size;
  const removed = new Set(envVars.filter((v) => v.status === 'removed').map((v) => v.name)).size;
  const undocumented = new Set(envVars.filter((v) => v.documented === false).map((v) => v.name)).size;
  const attention = findings.filter((f) => f.severity !== 'info').length;

  return (
    <div class="page inf">
      {head}

      <div class="inf-strip card" role="list">
        <div class="inf-strip-item" role="listitem">
          <span class="k">{tr('Fichiers', 'Files')}</span>
          <span class="v num">{fmt(items.length)}</span>
          <span class="h">{plural(groups.length, 'catégorie', 'category', 'catégories', 'categories')}</span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">{tr('Variables d’environnement', 'Environment variables')}</span>
          <span class="v num">
            <span class="inf-plus">+{fmt(added)}</span> <span class="inf-minus">−{fmt(removed)}</span>
          </span>
          <span class="h">{undocumented ? <span class="inf-warn">{plural(undocumented, 'non documentée', 'undocumented', 'non documentées', 'undocumented')}</span> : tr('toutes documentées', 'all documented')}</span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">{tr('Points d’attention', 'Points of attention')}</span>
          <span class={`v num ${attention ? 'inf-warn' : ''}`}>{fmt(attention)}</span>
          <span class="h">{plural(findings.length - attention, 'info', 'info', 'infos', 'info')}</span>
        </div>
      </div>

      {findings.length > 0 && (
        <Card title={tr('Points d’attention', 'Points of attention')} icon="warning" flush actions={<Count n={findings.length} />}>
          <Findings findings={findings} />
        </Card>
      )}

      {groups.length > 0 && (
        <div class="inf-groups">
          {groups.map((g) => (
            <Card
              key={g.id}
              class="inf-group"
              flush
              title={
                <span class="inf-group-title" title={g.hint}>
                  <Icon name={g.icon} />
                  {g.label}
                  <Count n={g.items.length} />
                </span>
              }
            >
              <ul class="inf-items">
                {g.items.map((item) => (
                  <ItemRow key={item.file} item={item} findings={byFile.get(item.file) ?? []} />
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      <Card
        title={tr('Variables d’environnement', 'Environment variables')}
        icon="key"
        flush
        actions={<span class="muted small">{tr('déclarées dans un .env* ou nouvellement lues par le code', 'declared in a .env* or newly read by the code')}</span>}
      >
        {envVars.length ? <EnvTable vars={envVars} /> : <Empty icon="ok" title={tr('Aucune variable d’environnement ajoutée ou retirée', 'No environment variable added or removed')} />}
      </Card>
    </div>
  );
}
