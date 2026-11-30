import { useMemo } from 'preact/hooks';
import type { DependencyChange, Ecosystem, Finding, Lockfile, Manifest } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Delta, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import { href, usePersistentState } from '../router';
import type { TabProps } from './types';
import './Dependencies.css';
import { tr } from '../../../src/i18n.js';

const ECOSYSTEM_LABEL: Record<Ecosystem, string> = {
  npm: 'npm', pip: 'PyPI', poetry: 'Poetry', go: 'Go modules', cargo: 'Cargo', maven: 'Maven', gradle: 'Gradle',
  composer: 'Composer', gem: 'RubyGems', nuget: 'NuGet', docker: 'Docker', actions: 'GitHub Actions',
};

/** Classe de badge et libellé de la nature du changement. */
const KIND: Record<DependencyChange['kind'], { cls: string; label: string }> = {
  added: { cls: 'added', label: tr('Ajoutée', 'Added') },
  removed: { cls: 'removed', label: tr('Retirée', 'Removed') },
  upgraded: { cls: 'modified', label: tr('Mise à jour', 'Upgraded') },
  downgraded: { cls: 'warning', label: tr('Rétrogradée', 'Downgraded') },
  changed: { cls: 'renamed', label: tr('Modifiée', 'Changed') },
};

const BUMP: Record<NonNullable<DependencyChange['bump']>, { cls: string; label: string; title: string }> = {
  major: { cls: 'warning', label: tr('Majeure', 'Major'), title: tr('Peut contenir des changements cassants : lire le changelog', 'May contain breaking changes: read the changelog') },
  minor: { cls: 'info', label: tr('Mineure', 'Minor'), title: tr('Nouvelles fonctionnalités, compatible selon semver', 'New features, compatible per semver') },
  patch: { cls: '', label: tr('Correctif', 'Patch'), title: tr('Corrections de bugs, compatible selon semver', 'Bug fixes, compatible per semver') },
  prerelease: { cls: 'warning', label: tr('Pré-version', 'Pre-release'), title: tr('Version alpha / bêta / RC : stabilité non garantie', 'Alpha / beta / RC version: stability not guaranteed') },
  unknown: { cls: '', label: tr('Non comparable', 'Not comparable'), title: tr('Contrainte non semver (tag, URL, branche…)', 'Non-semver constraint (tag, URL, branch…)') },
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
          {majors > 0 && <span class="badge warning">{plural(majors, 'majeure', 'major', 'majeures', 'major')}</span>}
          <span class="muted small">{plural(manifest.changes.length, 'changement', 'change')}</span>
        </span>
      }
    >
      {changes.length ? (
        <div class="scroll">
          <table class="table dep-changes">
            <thead>
              <tr>
                <th>{tr('Paquet', 'Package')}</th>
                <th>{tr('Avant → après', 'Before → after')}</th>
                <th>{tr('Changement', 'Change')}</th>
                <th>{tr('Montée', 'Bump')}</th>
                <th>{tr('Portée', 'Scope')}</th>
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
        <p class="muted small dep-pad">
          {tr(
            `Aucune dépendance ${scope === 'dev' ? 'de développement' : 'de production'} modifiée dans ce manifeste.`,
            `No ${scope === 'dev' ? 'development' : 'production'} dependency changed in this manifest.`,
          )}
        </p>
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
        <span class="badge ok dep-skim" title={tr('Régénérés par le gestionnaire de paquets : inutile de les relire ligne à ligne', 'Regenerated by the package manager: no need to review them line by line')}>
          <Icon name="eye" size={13} />
          {tr('À survoler', 'To skim')}
        </span>
      }
    >
      <div class="scroll">
        <table class="table dep-locks">
          <thead>
            <tr>
              <th>{tr('Fichier', 'File')}</th>
              <th class="num">{tr('Paquets changés', 'Packages changed')}</th>
              <th>{tr('Détail', 'Detail')}</th>
              <th class="num">{tr('Lignes', 'Lines')}</th>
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
                    <span class="muted">{tr('Format non analysé', 'Format not analyzed')}</span>
                  ) : (
                    <span class="dep-lock-detail">
                      <span class="dep-plus">+{fmt(l.packagesAdded ?? 0)} {tr('ajoutés', 'added')}</span>
                      <span class="dep-minus">−{fmt(l.packagesRemoved ?? 0)} {tr('retirés', 'removed')}</span>
                      <span class="dep-mod">~{fmt(l.packagesUpdated ?? 0)} {tr('mis à jour', 'updated')}</span>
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
          ? tr(
              'Les versions résolues découlent des manifestes ci-dessus (dépendances transitives comprises). Vérifiez seulement que le lockfile a bien été régénéré avec le même gestionnaire de paquets.',
              'The resolved versions follow from the manifests above (transitive dependencies included). Just check that the lockfile was regenerated with the same package manager.',
            )
          : tr(
              'Aucun manifeste ne change : la PR met à jour des dépendances transitives. Le nombre de paquets changés donne l’ampleur de la mise à jour.',
              'No manifest changes: the PR updates transitive dependencies. The number of changed packages gives the extent of the update.',
            )}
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
      title={tr('Dépendances', 'Dependencies')}
      description={tr(
        'Paquets ajoutés, retirés ou mis à jour par la PR, manifeste par manifeste (npm, Python, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet, actions GitHub). Montées majeures et rétrogradations en tête ; les lockfiles régénérés sont à survoler.',
        'Packages added, removed or updated by the PR, manifest by manifest (npm, Python, Go, Cargo, Maven, Gradle, Composer, Bundler, NuGet, GitHub Actions). Major bumps and downgrades first; regenerated lockfiles are to skim.',
      )}
      actions={
        hasDev && hasProd ? (
          <div class="seg" role="group" aria-label={tr('Portée des dépendances', 'Dependency scope')}>
            <button type="button" aria-pressed={effective === 'all'} onClick={() => setScope('all')}>
              {tr('Toutes', 'All')}
            </button>
            <button type="button" aria-pressed={effective === 'prod'} onClick={() => setScope('prod')}>
              Production
            </button>
            <button type="button" aria-pressed={effective === 'dev'} onClick={() => setScope('dev')}>
              {tr('Développement', 'Development')}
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
          <Empty icon="ok" title={tr('Aucune dépendance modifiée', 'No dependency changed')}>
            {tr('Cette PR ne touche ni manifeste (package.json, requirements.txt, go.mod…) ni lockfile.', 'This PR touches no manifest (package.json, requirements.txt, go.mod…) nor lockfile.')}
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
            <span class="k">{tr('Ajoutées', 'Added')}</span>
            <span class="v num dep-plus">+{fmt(count('added'))}</span>
            <span class="h">{newProd ? plural(newProd, 'en production', 'in production', 'en production', 'in production') : tr('aucune en production', 'none in production')}</span>
          </div>
          <div class="dep-strip-item" role="listitem">
            <span class="k">{tr('Retirées', 'Removed')}</span>
            <span class="v num dep-minus">−{fmt(count('removed'))}</span>
            <span class="h">{tr('des manifestes', 'from manifests')}</span>
          </div>
          <div class="dep-strip-item" role="listitem">
            <span class="k">{tr('Mises à jour', 'Updated')}</span>
            <span class="v num">{fmt(updated)}</span>
            <span class="h">{count('downgraded') ? <span class="dep-warn">{plural(count('downgraded'), 'rétrogradation', 'downgrade')}</span> : tr('versions modifiées', 'versions changed')}</span>
          </div>
          <div class="dep-strip-item" role="listitem">
            <span class="k">{tr('Majeures', 'Major')}</span>
            <span class={`v num ${majors ? 'dep-warn' : ''}`}>{fmt(majors)}</span>
            <span class="h">{majors ? tr('changelog à lire', 'changelog to read') : tr('aucune rupture semver', 'no semver break')}</span>
          </div>
        </div>
      )}

      {findings.length > 0 && (
        <Card title={tr('Points d’attention', 'Points of attention')} icon="warning" flush actions={<Count n={findings.length} severity={findings[0]?.severity} />}>
          <Findings findings={findings} />
        </Card>
      )}

      {manifests.length > 0 ? (
        <section class="dep-section" aria-labelledby="dep-manifests-title">
          <h2 id="dep-manifests-title" class="dep-section-title">
            <Icon name="dependencies" />
            {tr('Manifestes', 'Manifests')}
            <Count n={manifests.length} />
          </h2>
          {manifests.map((m) => (
            <ManifestCard key={m.file} manifest={m} scope={effective} findings={findings.filter((f) => f.file === m.file)} />
          ))}
        </section>
      ) : (
        <Card>
          <Empty icon="ok" title={tr('Aucun manifeste modifié', 'No manifest changed')}>
            {tr('Aucune dépendance déclarée n’est ajoutée, retirée ou mise à jour.', 'No declared dependency is added, removed or updated.')}
          </Empty>
        </Card>
      )}

      {lockfiles.length > 0 && <LockfilesCard lockfiles={lockfiles} hasManifests={manifests.length > 0} />}
    </div>
  );
}
