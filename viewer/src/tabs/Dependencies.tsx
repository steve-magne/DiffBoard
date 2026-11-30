import { useMemo } from 'preact/hooks';
import type { DependencyChange, Ecosystem, Finding, Lockfile, Manifest } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Delta, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import { href, usePersistentState } from '../router';
import type { TabProps } from './types';
import './Dependencies.css';

const ECOSYSTEM_LABEL: Record<Ecosystem, string> = {
  npm: 'npm', pip: 'PyPI', poetry: 'Poetry', go: 'Go modules', cargo: 'Cargo', maven: 'Maven', gradle: 'Gradle',
  composer: 'Composer', gem: 'RubyGems', nuget: 'NuGet', docker: 'Docker', actions: 'GitHub Actions',
};

/** Classe de badge et libellé de la nature du changement. */
const KIND: Record<DependencyChange['kind'], { cls: string; label: string }> = {
  added: { cls: 'added', label: 'Ajoutée' },
  removed: { cls: 'removed', label: 'Retirée' },
  upgraded: { cls: 'modified', label: 'Mise à jour' },
  downgraded: { cls: 'warning', label: 'Rétrogradée' },
  changed: { cls: 'renamed', label: 'Modifiée' },
};

const BUMP: Record<NonNullable<DependencyChange['bump']>, { cls: string; label: string; title: string }> = {
  major: { cls: 'warning', label: 'Majeure', title: 'Peut contenir des changements cassants : lire le changelog' },
  minor: { cls: 'info', label: 'Mineure', title: 'Nouvelles fonctionnalités, compatible selon semver' },
  patch: { cls: '', label: 'Correctif', title: 'Corrections de bugs, compatible selon semver' },
  prerelease: { cls: 'warning', label: 'Pré-version', title: 'Version alpha / bêta / RC : stabilité non garantie' },
  unknown: { cls: '', label: 'Non comparable', title: 'Contrainte non semver (tag, URL, branche…)' },
};

type Scope = 'all' | 'prod' | 'dev';

function Versions({ c }: { c: DependencyChange }) {
  if (c.kind === 'added') return <code class="dep-to">{c.to || '—'}</code>;
  if (c.kind === 'removed') return <code class="dep-from gone">{c.from || '—'}</code>;
  return (
    <span class="dep-versions">
      <code class="dep-from">{c.from || '—'}</code>
      <span class="dep-arrow" aria-label="devient">
        →
      </span>
      <code class="dep-to">{c.to || '—'}</code>
    </span>
  );
}

function ChangeRow({ c, manifest, findings }: { c: DependencyChange; manifest: Manifest; findings: Finding[] }) {
  const kind = KIND[c.kind];
  const bump = c.bump ? BUMP[c.bump] : undefined;
  const worst = findings.find((f) => f.severity === 'critical') ?? findings.find((f) => f.severity === 'warning');
  const ci = manifest.ecosystem === 'actions';
  return (
    <tr class={worst ? `dep-row-${worst.severity}` : ''}>
      <td>
        <div class="dep-name">
          {c.line ? (
            <a class="dep-pkg" href={href('files', { f: manifest.file, l: String(c.line) })} title={`${manifest.file}:${c.line}`}>
              {c.name}
            </a>
          ) : (
            <span class="dep-pkg">{c.name}</span>
          )}
          {worst && (
            <span class={`dep-flag ${worst.severity}`} title={findings.map((f) => f.title).join('\n')}>
              <Icon name={worst.severity} size={14} />
            </span>
          )}
        </div>
        {c.note && <div class="muted small">{c.note}</div>}
      </td>
      <td>
        <Versions c={c} />
      </td>
      <td class="nowrap">
        <StatusBadge status={kind.cls} label={kind.label} />
      </td>
      <td class="nowrap">
        {bump ? (
          <span class={`badge ${bump.cls} dep-bump`} title={bump.title}>
            {bump.label}
          </span>
        ) : (
          <span class="muted">—</span>
        )}
      </td>
      <td class="nowrap">
        <span class={`tag dep-scope ${c.dev ? 'dev' : 'prod'}`} title={c.section ? `Section : ${c.section}` : undefined}>
          {ci ? 'CI' : c.dev ? 'dev' : 'prod'}
        </span>
      </td>
    </tr>
  );
}

function ManifestCard({ manifest, scope, findings }: { manifest: Manifest; scope: Scope; findings: Finding[] }) {
  const changes = manifest.changes.filter((c) => scope === 'all' || (scope === 'dev') === c.dev);
  const majors = manifest.changes.filter((c) => c.bump === 'major').length;
  // Constats par paquet : leur id se termine par `:<nom du paquet>`.
  const byName = (name: string) => findings.filter((f) => f.id.endsWith(`:${manifest.file}:${name}`));
  return (
    <Card
      class="dep-manifest"
      flush
      title={
        <span class="dep-manifest-title">
          <FileLink path={manifest.file} />
          <span class="tag">{ECOSYSTEM_LABEL[manifest.ecosystem] ?? manifest.ecosystem}</span>
          <StatusBadge status={manifest.status} />
        </span>
      }
      actions={
        <span class="row dep-manifest-meta">
          {majors > 0 && <span class="badge warning">{plural(majors, 'majeure', 'majeures')}</span>}
          <span class="muted small">{plural(manifest.changes.length, 'changement')}</span>
        </span>
      }
    >
      {changes.length ? (
        <div class="scroll">
          <table class="table dep-changes">
            <thead>
              <tr>
                <th>Paquet</th>
                <th>Avant → après</th>
                <th>Changement</th>
                <th>Montée</th>
                <th>Portée</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((c) => (
                <ChangeRow key={`${c.name}|${c.section ?? ''}`} c={c} manifest={manifest} findings={byName(c.name)} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p class="muted small dep-pad">Aucune dépendance {scope === 'dev' ? 'de développement' : 'de production'} modifiée dans ce manifeste.</p>
      )}
    </Card>
  );
}

function LockfilesCard({ lockfiles, hasManifests }: { lockfiles: Lockfile[]; hasManifests: boolean }) {
  return (
    <Card
      title="Lockfiles"
      icon="key"
      flush
      actions={
        <span class="badge ok dep-skim" title="Régénérés par le gestionnaire de paquets : inutile de les relire ligne à ligne">
          <Icon name="eye" size={13} />À survoler
        </span>
      }
    >
      <div class="scroll">
        <table class="table dep-locks">
          <thead>
            <tr>
              <th>Fichier</th>
              <th class="num">Paquets changés</th>
              <th>Détail</th>
              <th class="num">Lignes</th>
            </tr>
          </thead>
          <tbody>
            {lockfiles.map((l) => (
              <tr key={l.file}>
                <td>
                  <FileLink path={l.file} />
                </td>
                <td class="num">{l.packagesChanged === undefined ? <span class="muted">—</span> : <strong>{fmt(l.packagesChanged)}</strong>}</td>
                <td class="small">
                  {l.packagesChanged === undefined ? (
                    <span class="muted">Format non analysé</span>
                  ) : (
                    <span class="dep-lock-detail">
                      <span class="dep-plus">+{fmt(l.packagesAdded ?? 0)} ajoutés</span>
                      <span class="dep-minus">−{fmt(l.packagesRemoved ?? 0)} retirés</span>
                      <span class="dep-mod">~{fmt(l.packagesUpdated ?? 0)} mis à jour</span>
                    </span>
                  )}
                </td>
                <td class="num">
                  <Delta additions={l.additions} deletions={l.deletions} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p class="muted small dep-pad dep-lock-note">
        {hasManifests
          ? 'Les versions résolues découlent des manifestes ci-dessus (dépendances transitives comprises). Vérifiez seulement que le lockfile a bien été régénéré avec le même gestionnaire de paquets.'
          : 'Aucun manifeste ne change : la PR met à jour des dépendances transitives. Le nombre de paquets changés donne l’ampleur de la mise à jour.'}
      </p>
    </Card>
  );
}

export function DependenciesTab({ report }: TabProps) {
  const { manifests, lockfiles, findings } = report.dependencies;
  const [scope, setScope] = usePersistentState<Scope>('diffboard:deps:scope', 'all');
  const all = useMemo(() => manifests.flatMap((m) => m.changes.map((c) => ({ c, eco: m.ecosystem }))), [manifests]);
  const hasDev = all.some(({ c }) => c.dev);
  const hasProd = all.some(({ c }) => !c.dev);
  const effective: Scope = hasDev && hasProd ? scope : 'all';

  const head = (
    <PageHead
      title="Dépendances"
      description="Paquets ajoutés, retirés ou mis à jour par la PR, manifeste par manifeste (npm, Python, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet, actions GitHub). Montées majeures et rétrogradations en tête ; les lockfiles régénérés sont à survoler."
      actions={
        hasDev && hasProd ? (
          <div class="seg" role="group" aria-label="Portée des dépendances">
            <button type="button" aria-pressed={effective === 'all'} onClick={() => setScope('all')}>
              Toutes
            </button>
            <button type="button" aria-pressed={effective === 'prod'} onClick={() => setScope('prod')}>
              Production
            </button>
            <button type="button" aria-pressed={effective === 'dev'} onClick={() => setScope('dev')}>
              Développement
            </button>
          </div>
        ) : undefined
      }
    />
  );

  if (!manifests.length && !lockfiles.length && !findings.length) {
    return (
      <div class="page dep">
        {head}
        <Card>
          <Empty icon="ok" title="Aucune dépendance modifiée">
            Cette PR ne touche ni manifeste (package.json, requirements.txt, go.mod…) ni lockfile.
          </Empty>
        </Card>
      </div>
    );
  }

  const count = (k: DependencyChange['kind']) => all.filter(({ c }) => c.kind === k).length;
  const updated = count('upgraded') + count('downgraded') + count('changed');
  const majors = all.filter(({ c }) => c.bump === 'major').length;
  const newProd = all.filter(({ c, eco }) => c.kind === 'added' && !c.dev && eco !== 'actions').length;

  return (
    <div class="page dep">
      {head}

      {/* Chiffres clés : seulement si un manifeste change (un lockfile seul n'a rien à y montrer). */}
      {all.length > 0 && (
        <div class="dep-strip card" role="list">
          <div class="dep-strip-item" role="listitem">
            <span class="k">Ajoutées</span>
            <span class="v num dep-plus">+{fmt(count('added'))}</span>
            <span class="h">{newProd ? plural(newProd, 'en production', 'en production') : 'aucune en production'}</span>
          </div>
          <div class="dep-strip-item" role="listitem">
            <span class="k">Retirées</span>
            <span class="v num dep-minus">−{fmt(count('removed'))}</span>
            <span class="h">des manifestes</span>
          </div>
          <div class="dep-strip-item" role="listitem">
            <span class="k">Mises à jour</span>
            <span class="v num">{fmt(updated)}</span>
            <span class="h">{count('downgraded') ? <span class="dep-warn">{plural(count('downgraded'), 'rétrogradation', 'rétrogradations')}</span> : 'versions modifiées'}</span>
          </div>
          <div class="dep-strip-item" role="listitem">
            <span class="k">Majeures</span>
            <span class={`v num ${majors ? 'dep-warn' : ''}`}>{fmt(majors)}</span>
            <span class="h">{majors ? 'changelog à lire' : 'aucune rupture semver'}</span>
          </div>
        </div>
      )}

      {findings.length > 0 && (
        <Card title="Points d’attention" icon="warning" flush actions={<Count n={findings.length} severity={findings[0]?.severity} />}>
          <Findings findings={findings} />
        </Card>
      )}

      {manifests.length > 0 ? (
        <section class="dep-section" aria-labelledby="dep-manifests-title">
          <h2 id="dep-manifests-title" class="dep-section-title">
            <Icon name="dependencies" />
            Manifestes
            <Count n={manifests.length} />
          </h2>
          {manifests.map((m) => (
            <ManifestCard key={m.file} manifest={m} scope={effective} findings={findings.filter((f) => f.file === m.file)} />
          ))}
        </section>
      ) : (
        <Card>
          <Empty icon="ok" title="Aucun manifeste modifié">
            Aucune dépendance déclarée n’est ajoutée, retirée ou mise à jour.
          </Empty>
        </Card>
      )}

      {lockfiles.length > 0 && <LockfilesCard lockfiles={lockfiles} hasManifests={manifests.length > 0} />}
    </div>
  );
}
