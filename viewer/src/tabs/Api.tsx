import { useMemo, useState } from 'preact/hooks';
import type { ApiEndpoint, ApiSpec, ApiSpecChange, PublicApiChange } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Callout, Card, Count, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import { usePersistentState } from '../router';
import type { TabProps } from './types';
import './Api.css';
import { tr } from '../../../src/i18n.js';

const FORMAT_LABEL: Record<ApiSpec['format'], string> = { openapi: 'OpenAPI', graphql: 'GraphQL', protobuf: 'Protobuf', jsonschema: 'JSON Schema' };
const CHANGE_LABEL: Record<ApiSpecChange['kind'], string> = { added: tr('Ajouté', 'Added'), removed: tr('Retiré', 'Removed'), modified: tr('Modifié', 'Changed') };
const ENDPOINT_RANK: Record<ApiEndpoint['status'], number> = { removed: 0, modified: 1, added: 2 };
const MAX_ROWS = 40;

/** Pastille de méthode HTTP colorée (GET bleu, POST vert, PUT/PATCH ambre, DELETE rouge). */
function Method({ method }: { method: string }) {
  const m = method.toUpperCase();
  const cls = m === 'GET' ? 'get' : m === 'POST' ? 'post' : m === 'PUT' || m === 'PATCH' ? 'put' : m === 'DELETE' ? 'delete' : 'other';
  return (
    <span class={`api-method ${cls}`} title={m === '*' ? tr('Toutes méthodes', 'All methods') : undefined}>
      {m === '*' ? 'ALL' : m}
    </span>
  );
}

/** Chemin d'URL sécable uniquement avant un `/` (pas au milieu d'un segment). */
function breakable(path: string) {
  return path.split('/').map((seg, i) => (i === 0 ? seg : [<wbr key={i} />, `/${seg}`]));
}

function Breaking() {
  return <span class="badge critical api-breaking">{tr('Cassant', 'Breaking')}</span>;
}

// ───────────────────────────── Contrats ─────────────────────────────

function SpecCard({ spec, breakingOnly }: { spec: ApiSpec; breakingOnly: boolean }) {
  const [all, setAll] = useState(false);
  // Les ruptures d'abord, puis l'ordre du contrat (chemin, méthode).
  const rows = useMemo(() => {
    const list = spec.changes.map((c, i) => ({ c, i })).filter(({ c }) => !breakingOnly || c.breaking);
    return list.sort((a, b) => Number(b.c.breaking) - Number(a.c.breaking) || a.i - b.i).map(({ c }) => c);
  }, [spec, breakingOnly]);
  const breaking = spec.changes.filter((c) => c.breaking).length;
  const shown = all ? rows : rows.slice(0, MAX_ROWS);
  const { base, head } = spec.version ?? {};

  return (
    <Card
      class="api-spec"
      flush
      title={
        <span class="api-spec-title">
          <FileLink path={spec.file} />
          <span class="tag">{FORMAT_LABEL[spec.format]}</span>
          <StatusBadge status={spec.status} />
        </span>
      }
      actions={
        <span class="row api-spec-meta">
          {(base || head) && (
            <span class="muted small mono" title={tr('Version déclarée par le contrat (info.version)', 'Version declared by the contract (info.version)')}>
              {base && head && base !== head ? `v${base} → v${head}` : `v${head ?? base}`}
            </span>
          )}
          {breaking > 0 && <span class="badge solid critical">{plural(breaking, 'rupture', 'breaking change')}</span>}
          {!spec.error && <span class="muted small">{plural(spec.changes.length, 'changement', 'change')}</span>}
        </span>
      }
    >
      {spec.error ? (
        <div class="api-pad">
          <Callout kind="warning">{spec.error}</Callout>
        </div>
      ) : !spec.changes.length ? (
        <p class="muted small api-pad">
          {tr('Aucun changement structurel : descriptions, exemples ou mise en forme uniquement.', 'No structural change: descriptions, examples or formatting only.')}
        </p>
      ) : (
        <div class="scroll">
          <table class="table api-changes">
            <thead>
              <tr>
                <th>Type</th>
                <th>{tr('Cible', 'Target')}</th>
                <th>{tr('Détail', 'Detail')}</th>
                <th>
                  <span class="api-sr-only">{tr('Compatibilité', 'Compatibility')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c, i) => (
                <tr key={`${c.target}|${c.detail}|${i}`} class={c.breaking ? 'api-row-breaking' : ''}>
                  <td class="nowrap">
                    <StatusBadge status={c.kind} label={CHANGE_LABEL[c.kind]} />
                  </td>
                  <td>
                    <code class="api-target">{c.target}</code>
                  </td>
                  <td class="api-detail">{c.detail}</td>
                  <td class="nowrap api-flag">{c.breaking && <Breaking />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > MAX_ROWS && (
            <div class="api-more">
              <button type="button" class="btn" onClick={() => setAll(!all)} aria-expanded={all}>
                {all ? tr('Réduire', 'Collapse') : tr(`Afficher les ${fmt(rows.length - MAX_ROWS)} autres changements`, `Show the ${fmt(rows.length - MAX_ROWS)} other changes`)}
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ───────────────────────────── Endpoints ─────────────────────────────

function Documented({ e }: { e: ApiEndpoint }) {
  if (e.documented === undefined) return <span class="muted">—</span>;
  if (e.status === 'removed') {
    return e.documented ? <span class="muted small">{tr('Décrit à la base', 'Described at base')}</span> : <span class="muted small">{tr('Non décrit', 'Not described')}</span>;
  }
  return e.documented ? (
    <span class="api-doc ok">
      <Icon name="check" size={14} />
      {tr('Décrit', 'Described')}
    </span>
  ) : (
    <span class="badge warning" title={tr('Absent des contrats OpenAPI du dépôt', 'Missing from the repository’s OpenAPI contracts')}>
      {tr('Absent du contrat', 'Not in contract')}
    </span>
  );
}

function EndpointsTable({ endpoints }: { endpoints: ApiEndpoint[] }) {
  const rows = useMemo(
    () => [...endpoints].sort((a, b) => ENDPOINT_RANK[a.status] - ENDPOINT_RANK[b.status] || a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
    [endpoints],
  );
  return (
    <div class="scroll">
      <table class="table api-endpoints">
        <thead>
          <tr>
            <th>{tr('Méthode', 'Method')}</th>
            <th>{tr('Chemin', 'Path')}</th>
            <th>{tr('Statut', 'Status')}</th>
            <th>{tr('Contrat', 'Contract')}</th>
            <th>Framework</th>
            <th>{tr('Déclaration', 'Declaration')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={`${e.method} ${e.path} ${e.file}`} class={e.status === 'removed' ? 'api-row-breaking' : ''}>
              <td>
                <Method method={e.method} />
              </td>
              <td>
                <code class={`api-path ${e.status === 'removed' ? 'gone' : ''}`}>{breakable(e.path)}</code>
              </td>
              <td class="nowrap">
                {e.movedFrom ? <StatusBadge status="renamed" label={tr('Déplacé', 'Moved')} /> : <StatusBadge status={e.status} />}
                {e.movedFrom && (
                  <div class="muted small api-moved">
                    depuis <FileLink path={e.movedFrom} short />
                  </div>
                )}
              </td>
              <td class="nowrap">
                <Documented e={e} />
              </td>
              <td class="muted nowrap">{e.framework}</td>
              <td>
                <FileLink path={e.file} line={e.line} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────────── API publique ─────────────────────────────

function Signature({ p }: { p: PublicApiChange }) {
  const { before, after } = p.signature ?? {};
  if (p.change === 'modified' && before && after) {
    return (
      <div class="api-sig">
        <code class="api-sig-before" title={tr('Avant', 'Before')}>
          {before}
        </code>
        <code class="api-sig-after" title={tr('Après', 'After')}>
          {after}
        </code>
      </div>
    );
  }
  const text = after ?? before;
  return text ? <code class={`api-sig-one ${p.change === 'removed' ? 'gone' : ''}`}>{text}</code> : <span class="muted">—</span>;
}

/** Ligne mise en évidence : rouge pour un export retiré encore utilisé, ambre pour une signature incompatible. */
const publicRowClass = (p: PublicApiChange) => (!p.usedBy?.length ? '' : p.change === 'removed' ? 'api-row-breaking' : 'api-row-warning');

function Impact({ p }: { p: PublicApiChange }) {
  if (p.usedBy?.length) {
    return (
      <div class="api-impact">
        {p.change === 'removed' ? <span class="badge critical">{tr('Encore utilisé', 'Still used')}</span> : <span class="badge warning">{tr('Appelants à vérifier', 'Callers to check')}</span>}
        {p.note && <span class="api-note small">{p.note}</span>}
        <ul class="api-users">
          {p.usedBy.slice(0, 5).map((u) => (
            <li key={u}>
              <FileLink path={u} />
            </li>
          ))}
          {p.usedBy.length > 5 && <li class="muted small">{tr(`… et ${fmt(p.usedBy.length - 5)} autre(s)`, `… and ${fmt(p.usedBy.length - 5)} more`)}</li>}
        </ul>
      </div>
    );
  }
  if (p.change === 'modified' && p.compatible) return <span class="badge ok">Compatible</span>;
  if (p.note) return <span class="api-note small">{p.note}</span>;
  return <span class="muted">—</span>;
}

function PublicApiTable({ items }: { items: PublicApiChange[] }) {
  return (
    <div class="scroll">
      <table class="table api-public">
        <thead>
          <tr>
            <th>{tr('Symbole', 'Symbol')}</th>
            <th>{tr('Changement', 'Change')}</th>
            <th>{tr('Déclaration', 'Declaration')}</th>
            <th class="num">{tr('Dépendants', 'Dependents')}</th>
            <th>Impact</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={`${p.file}#${p.symbol}`} class={publicRowClass(p)}>
              <td>
                <div class="api-symbol">
                  <code>{p.symbol}</code>
                  <span class="tag">{p.kind}</span>
                </div>
                <FileLink path={p.file} line={p.line} />
              </td>
              <td class="nowrap">
                <StatusBadge status={p.change} label={CHANGE_LABEL[p.change]} />
              </td>
              <td class="api-sig-cell">
                <Signature p={p} />
              </td>
              <td class="num">
                <span class={p.dependents ? '' : 'muted'} title={tr('Fichiers qui importent ce fichier', 'Files importing this file')}>
                  {fmt(p.dependents)}
                </span>
              </td>
              <td>
                <Impact p={p} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────────── Onglet ─────────────────────────────

export function ApiTab({ report }: TabProps) {
  const { specs, endpoints, publicApi, findings } = report.api;
  const [breakingOnly, setBreakingOnly] = usePersistentState('diffboard:api:breaking-only', false);
  const [scope, setScope] = usePersistentState<'used' | 'all'>('diffboard:api:public-scope', 'used');

  const breakingCount = specs.reduce((n, s) => n + s.changes.filter((c) => c.breaking).length, 0);
  const count = (s: ApiEndpoint['status']) => endpoints.filter((e) => e.status === s).length;
  const publicUsed = publicApi.filter((p) => p.dependents > 0);
  const publicRisky = publicApi.filter((p) => p.usedBy?.length);
  const publicBroken = publicRisky.filter((p) => p.change === 'removed');

  const shownSpecs = breakingOnly ? specs.filter((s) => s.changes.some((c) => c.breaking) || (s.error && s.status !== 'deleted')) : specs;
  const shownEndpoints = breakingOnly ? endpoints.filter((e) => e.status === 'removed') : endpoints;
  const shownPublic = breakingOnly ? publicRisky : scope === 'used' && publicUsed.length ? publicUsed : publicApi;

  const head = (
    <PageHead
      title={tr('API & contrats', 'API & contracts')}
      description={tr(
        'Ce que la PR change pour ceux qui consomment le code : contrats d’API (OpenAPI, GraphQL, Protobuf), endpoints HTTP déclarés dans le code et symboles exportés importés par d’autres fichiers. Les changements cassants sont signalés en rouge ; les ajouts compatibles peuvent être survolés.',
        'What the PR changes for those who consume the code: API contracts (OpenAPI, GraphQL, Protobuf), HTTP endpoints declared in the code and exported symbols imported by other files. Breaking changes are flagged in red; compatible additions can be skimmed.',
      )}
      actions={
        <button type="button" class="btn" aria-pressed={breakingOnly} onClick={() => setBreakingOnly(!breakingOnly)} title={tr('Masquer tout ce qui reste compatible pour les clients existants', 'Hide everything that stays compatible for existing clients')}
        >
          <Icon name="critical" size={14} />
          {tr('Changements cassants uniquement', 'Breaking changes only')}
        </button>
      }
    />
  );

  if (!specs.length && !endpoints.length && !publicApi.length && !findings.length) {
    return (
      <div class="page api">
        {head}
        <Card>
          <Empty icon="ok" title={tr('Aucun changement d’API ni de contrat', 'No API or contract change')}>
            {tr('Cette PR ne modifie ni contrat d’API, ni endpoint HTTP, ni symbole exporté d’un module source.', 'This PR changes no API contract, HTTP endpoint or exported symbol of a source module.')}
          </Empty>
        </Card>
      </div>
    );
  }

  return (
    <div class="page api">
      {head}

      <div class="api-strip card" role="list">
        <div class="api-strip-item" role="listitem">
          <span class="k">{tr('Changements cassants', 'Breaking changes')}</span>
          <span class={`v num ${breakingCount ? 'api-crit' : 'api-ok'}`}>{fmt(breakingCount)}</span>
          <span class="h">{tr('dans', 'in')} {plural(specs.length, 'contrat modifié', 'changed contract', 'contrats modifiés')}</span>
        </div>
        <div class="api-strip-item" role="listitem">
          <span class="k">Endpoints</span>
          <span class="v num">
            <span class="api-plus">+{fmt(count('added'))}</span> <span class="api-minus">−{fmt(count('removed'))}</span> <span class="api-mod">~{fmt(count('modified'))}</span>
          </span>
          <span class="h">{tr('ajoutés, retirés, modifiés', 'added, removed, changed')}</span>
        </div>
        <div class="api-strip-item" role="listitem">
          <span class="k">{tr('API publique', 'Public API')}</span>
          <span class="v num">{fmt(publicApi.length)}</span>
          <span class="h">
            {publicBroken.length ? (
              <span class="api-crit">{plural(publicBroken.length, 'export retiré encore utilisé', 'removed export still used', 'exports retirés encore utilisés', 'removed exports still used')}</span>
            ) : publicRisky.length ? (
              <span class="api-warn">{plural(publicRisky.length, 'signature à vérifier', 'signature to check', 'signatures à vérifier')}</span>
            ) : (
              tr(`${plural(publicUsed.length, 'symbole importé', '', 'symboles importés')} ailleurs`, `${plural(publicUsed.length, '', 'symbol imported', '', 'symbols imported')} elsewhere`)
            )}
          </span>
        </div>
      </div>

      {findings.length > 0 && (
        <Card title={tr('Points d’attention', 'Points of attention')} icon="warning" flush actions={<Count n={findings.length} severity={findings[0]?.severity} />}>
          <Findings findings={findings} />
        </Card>
      )}

      <section class="api-section" aria-labelledby="api-specs-title">
        <h2 id="api-specs-title" class="api-section-title">
          <Icon name="api" />
          {tr('Contrats', 'Contracts')}
          <Count n={shownSpecs.length} />
        </h2>
        {shownSpecs.length ? (
          shownSpecs.map((s) => <SpecCard key={s.file} spec={s} breakingOnly={breakingOnly} />)
        ) : (
          <Card>
            <Empty icon="ok" title={breakingOnly && specs.length ? tr('Aucun changement cassant dans les contrats', 'No breaking change in the contracts') : tr('Aucun contrat d’API modifié', 'No API contract changed')}>
              {breakingOnly && specs.length
                ? tr('Les contrats modifiés restent compatibles pour les clients existants.', 'The changed contracts stay compatible for existing clients.')
                : tr('Ni fichier OpenAPI / Swagger, ni schéma GraphQL, ni fichier Protobuf dans cette PR.', 'No OpenAPI / Swagger file, GraphQL schema or Protobuf file in this PR.')}
            </Empty>
          </Card>
        )}
      </section>

      <Card
        title={tr('Endpoints du code', 'Code endpoints')}
        icon="link"
        flush
        actions={<span class="muted small">{tr('déclarés dans les fichiers modifiés', 'declared in the changed files')} (Express, NestJS, Next.js, FastAPI, Django, Spring, Rails, Go…)</span>}
      >
        {shownEndpoints.length ? (
          <EndpointsTable endpoints={shownEndpoints} />
        ) : (
          <Empty icon="ok" title={breakingOnly && endpoints.length ? tr('Aucun endpoint retiré', 'No endpoint removed') : tr('Aucun endpoint ajouté, retiré ou modifié', 'No endpoint added, removed or changed')} />
        )}
      </Card>

      <Card
        title={tr('API publique des modules', 'Public API of modules')}
        icon="layers"
        flush
        actions={
          !breakingOnly && publicUsed.length > 0 && publicUsed.length < publicApi.length ? (
            <div class="seg" role="group" aria-label={tr('Symboles affichés', 'Displayed symbols')}>
              <button type="button" aria-pressed={scope === 'used'} onClick={() => setScope('used')}>
                {tr('Importés ailleurs', 'Imported elsewhere')} ({fmt(publicUsed.length)})
              </button>
              <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
                {tr('Tous', 'All')} ({fmt(publicApi.length)})
              </button>
            </div>
          ) : (
            <span class="muted small">{tr('symboles exportés ajoutés, retirés ou dont la déclaration change', 'exported symbols added, removed or whose declaration changes')}</span>
          )
        }
      >
        {shownPublic.length ? (
          <PublicApiTable items={shownPublic} />
        ) : (
          <Empty
            icon="ok"
            title={breakingOnly && publicApi.length ? tr('Aucun export retiré ou incompatible encore utilisé', 'No removed or incompatible export still used') : tr('Aucun symbole exporté modifié', 'No exported symbol changed')}
          />
        )}
      </Card>
    </div>
  );
}
