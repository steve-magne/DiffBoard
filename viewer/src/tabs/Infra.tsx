import { useMemo } from 'preact/hooks';
import type { EnvVarChange, Finding, InfraCategory, InfraItem, Severity } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Infra.css';

const CATEGORIES: { id: InfraCategory; label: string; icon: string; hint: string }[] = [
  { id: 'ci', label: 'CI / CD', icon: 'zap', hint: 'Pipelines, déclencheurs, permissions et étapes.' },
  { id: 'docker', label: 'Conteneurs', icon: 'layers', hint: 'Images, ports, utilisateur et commande de démarrage.' },
  { id: 'kubernetes', label: 'Kubernetes', icon: 'infra', hint: 'Ressources, replicas, images et limites.' },
  { id: 'helm', label: 'Helm', icon: 'infra', hint: 'Charts et valeurs de déploiement.' },
  { id: 'terraform', label: 'Terraform', icon: 'architecture', hint: 'Ressources créées, modifiées ou détruites au prochain apply.' },
  { id: 'iac', label: 'Infrastructure as code', icon: 'architecture', hint: 'Pulumi, CDK, Ansible, Bicep et scripts d’infrastructure.' },
  { id: 'serverless', label: 'Hébergement', icon: 'external', hint: 'Vercel, Netlify, Fly.io, Serverless…' },
  { id: 'env', label: 'Fichiers d’environnement', icon: 'key', hint: 'Variables déclarées dans les fichiers .env*.' },
  { id: 'build', label: 'Build & outillage', icon: 'commit', hint: 'Scripts npm, engines, options de compilation.' },
  { id: 'config', label: 'Configuration', icon: 'files', hint: 'Autres fichiers de configuration (YAML, JSON, TOML…).' },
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

/** Découpe un fait « Libellé : avant → après » produit par l'analyseur. */
export function parseFact(text: string): ParsedFact {
  const i = text.indexOf(' : ');
  const label = i >= 0 ? text.slice(0, i) : text;
  const value = i >= 0 ? text.slice(i + 3) : undefined;
  const arrow = value?.indexOf(' → ') ?? -1;
  // « test (jest → vitest run) » : la flèche est entre parenthèses, on garde la valeur entière.
  const split = value !== undefined && arrow > 0 && !value.slice(0, arrow).includes('(');
  const before = split ? value!.slice(0, arrow) : undefined;
  const after = split ? value!.slice(arrow + 3) : undefined;
  // Pas de \b : sans drapeau u, « é » n'est pas un caractère de mot.
  let kind: FactKind = 'neutral';
  if (/^… et \d+/.test(text)) kind = 'neutral';
  else if (after === '(retiré)' || /retiré|supprimé/i.test(label) || /\(retiré\)$/.test(value ?? '')) kind = 'del';
  else if (/ajouté|défini|utilisé/i.test(label) || /\(ajouté\)$/.test(value ?? '')) kind = 'add';
  else if (split || /modifié|déplacé|renommé/i.test(label)) kind = 'mod';
  return { kind, label, value: split ? undefined : value?.replace(/ \((ajouté|retiré)\)$/, ''), before, after: after === '(retiré)' ? undefined : after };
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
          <span class="inf-arrow" aria-label="devient">
            →
          </span>
          {f.after !== undefined ? <code class="inf-after">{f.after}</code> : <span class="muted small">retiré</span>}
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
            <span class="muted small">{findings.length > 1 ? 'constats' : 'constat'}</span>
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
          {item.status === 'deleted' ? 'Fichier supprimé.' : 'Aucun fait structuré extrait : voir le diff du fichier.'}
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
  if (row.read.some((v) => v.documented === false)) return { cls: 'warning', label: 'Non documentée', title: 'Lue par le code mais absente des modèles .env.example' };
  if (row.declared.some((v) => v.status === 'removed')) return { cls: 'removed', label: 'Retirée', title: 'Retirée d’un fichier .env*' };
  if (row.declared.some((v) => v.status === 'added')) return { cls: 'info', label: 'À configurer', title: 'À définir dans chaque environnement avant le déploiement' };
  return { cls: 'ok', label: 'Documentée', title: 'Présente dans un modèle .env.example' };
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
            <th>État</th>
            <th>Fichier .env*</th>
            <th>Lue par le code</th>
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
                        <span class={`inf-decl ${v.status}`} key={v.file} title={v.status === 'added' ? 'Ajoutée dans ce fichier' : 'Retirée de ce fichier'}>
                          <span class="inf-sign" aria-label={v.status === 'added' ? 'ajoutée' : 'retirée'}>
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
      description="Ce que la PR change dans la façon dont le produit est construit, testé et déployé : CI/CD, conteneurs, Kubernetes, Terraform, variables d’environnement et configuration. Chaque fichier est résumé en faits vérifiables (avant → après)."
    />
  );

  if (!items.length && !envVars.length && !findings.length) {
    return (
      <div class="page inf">
        {head}
        <Card>
          <Empty icon="ok" title="Aucun changement d’infrastructure ni de configuration">
            Cette PR ne touche ni la CI, ni les conteneurs, ni le déploiement, ni les variables d’environnement.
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
          <span class="k">Fichiers</span>
          <span class="v num">{fmt(items.length)}</span>
          <span class="h">{plural(groups.length, 'catégorie')}</span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">Variables d’environnement</span>
          <span class="v num">
            <span class="inf-plus">+{fmt(added)}</span> <span class="inf-minus">−{fmt(removed)}</span>
          </span>
          <span class="h">{undocumented ? <span class="inf-warn">{plural(undocumented, 'non documentée', 'non documentées')}</span> : 'toutes documentées'}</span>
        </div>
        <div class="inf-strip-item" role="listitem">
          <span class="k">Points d’attention</span>
          <span class={`v num ${attention ? 'inf-warn' : ''}`}>{fmt(attention)}</span>
          <span class="h">{plural(findings.length - attention, 'info')}</span>
        </div>
      </div>

      {findings.length > 0 && (
        <Card title="Points d’attention" icon="warning" flush actions={<Count n={findings.length} />}>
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

      <Card title="Variables d’environnement" icon="key" flush actions={<span class="muted small">déclarées dans un .env* ou nouvellement lues par le code</span>}>
        {envVars.length ? <EnvTable vars={envVars} /> : <Empty icon="ok" title="Aucune variable d’environnement ajoutée ou retirée" />}
      </Card>
    </div>
  );
}
