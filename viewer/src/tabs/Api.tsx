import { useMemo, useState } from 'preact/hooks';
import type { ApiEndpoint, ApiSpec, ApiSpecChange, PublicApiChange } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Callout, Card, Count, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import { usePersistentState } from '../router';
import type { TabProps } from './types';
import './Api.css';

const FORMAT_LABEL: Record<ApiSpec['format'], string> = { openapi: 'OpenAPI', graphql: 'GraphQL', protobuf: 'Protobuf', jsonschema: 'JSON Schema' };
const CHANGE_LABEL: Record<ApiSpecChange['kind'], string> = { added: 'Ajouté', removed: 'Retiré', modified: 'Modifié' };
const ENDPOINT_RANK: Record<ApiEndpoint['status'], number> = { removed: 0, modified: 1, added: 2 };
const MAX_ROWS = 40;

/** Pastille de méthode HTTP colorée (GET bleu, POST vert, PUT/PATCH ambre, DELETE rouge). */
function Method({ method }: { method: string }) {
  const m = method.toUpperCase();
  const cls = m === 'GET' ? 'get' : m === 'POST' ? 'post' : m === 'PUT' || m === 'PATCH' ? 'put' : m === 'DELETE' ? 'delete' : 'other';
  return (
    <span class={`api-method ${cls}`} title={m === '*' ? 'Toutes méthodes' : undefined}>
      {m === '*' ? 'ALL' : m}
    </span>
  );
}

/** Chemin d'URL sécable uniquement avant un `/` (pas au milieu d'un segment). */
function breakable(path: string) {
  return path.split('/').map((seg, i) => (i === 0 ? seg : [<wbr key={i} />, `/${seg}`]));
}

function Breaking() {
  return <span class="badge critical api-breaking">Cassant</span>;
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
            <span class="muted small mono" title="Version déclarée par le contrat (info.version)">
              {base && head && base !== head ? `v${base} → v${head}` : `v${head ?? base}`}
            </span>
          )}
          {breaking > 0 && <span class="badge solid critical">{plural(breaking, 'rupture', 'ruptures')}</span>}
          {!spec.error && <span class="muted small">{plural(spec.changes.length, 'changement')}</span>}
        </span>
      }
    >
      {spec.error ? (
        <div class="api-pad">
          <Callout kind="warning">{spec.error}</Callout>
        </div>
      ) : !spec.changes.length ? (
        <p class="muted small api-pad">Aucun changement structurel : descriptions, exemples ou mise en forme uniquement.</p>
      ) : (
        <div class="scroll">
          <table class="table api-changes">
            <thead>
              <tr>
                <th>Type</th>
                <th>Cible</th>
                <th>Détail</th>
                <th>
                  <span class="api-sr-only">Compatibilité</span>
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
                {all ? 'Réduire' : `Afficher les ${fmt(rows.length - MAX_ROWS)} autres changements`}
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
    return e.documented ? <span class="muted small">Décrit à la base</span> : <span class="muted small">Non décrit</span>;
  }
  return e.documented ? (
    <span class="api-doc ok">
      <Icon name="check" size={14} />
      Décrit
    </span>
  ) : (
    <span class="badge warning" title="Absent des contrats OpenAPI du dépôt">
      Absent du contrat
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
            <th>Méthode</th>
            <th>Chemin</th>
            <th>Statut</th>
            <th>Contrat</th>
            <th>Framework</th>
            <th>Déclaration</th>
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
                {e.movedFrom ? <StatusBadge status="renamed" label="Déplacé" /> : <StatusBadge status={e.status} />}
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
        <code class="api-sig-before" title="Avant">
          {before}
        </code>
        <code class="api-sig-after" title="Après">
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
        {p.change === 'removed' ? <span class="badge critical">Encore utilisé</span> : <span class="badge warning">Appelants à vérifier</span>}
        {p.note && <span class="api-note small">{p.note}</span>}
        <ul class="api-users">
          {p.usedBy.slice(0, 5).map((u) => (
            <li key={u}>
              <FileLink path={u} />
            </li>
          ))}
          {p.usedBy.length > 5 && <li class="muted small">… et {fmt(p.usedBy.length - 5)} autre(s)</li>}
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
            <th>Symbole</th>
            <th>Changement</th>
            <th>Déclaration</th>
            <th class="num">Dépendants</th>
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
                <span class={p.dependents ? '' : 'muted'} title="Fichiers qui importent ce fichier">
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
      title="API & contrats"
      description="Ce que la PR change pour ceux qui consomment le code : contrats d’API (OpenAPI, GraphQL, Protobuf), endpoints HTTP déclarés dans le code et symboles exportés importés par d’autres fichiers. Les changements cassants sont signalés en rouge ; les ajouts compatibles peuvent être survolés."
      actions={
        <button type="button" class="btn" aria-pressed={breakingOnly} onClick={() => setBreakingOnly(!breakingOnly)} title="Masquer tout ce qui reste compatible pour les clients existants">
          <Icon name="critical" size={14} />
          Changements cassants uniquement
        </button>
      }
    />
  );

  if (!specs.length && !endpoints.length && !publicApi.length && !findings.length) {
    return (
      <div class="page api">
        {head}
        <Card>
          <Empty icon="ok" title="Aucun changement d’API ni de contrat">
            Cette PR ne modifie ni contrat d’API, ni endpoint HTTP, ni symbole exporté d’un module source.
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
          <span class="k">Changements cassants</span>
          <span class={`v num ${breakingCount ? 'api-crit' : 'api-ok'}`}>{fmt(breakingCount)}</span>
          <span class="h">dans {plural(specs.length, 'contrat modifié', 'contrats modifiés')}</span>
        </div>
        <div class="api-strip-item" role="listitem">
          <span class="k">Endpoints</span>
          <span class="v num">
            <span class="api-plus">+{fmt(count('added'))}</span> <span class="api-minus">−{fmt(count('removed'))}</span> <span class="api-mod">~{fmt(count('modified'))}</span>
          </span>
          <span class="h">ajoutés, retirés, modifiés</span>
        </div>
        <div class="api-strip-item" role="listitem">
          <span class="k">API publique</span>
          <span class="v num">{fmt(publicApi.length)}</span>
          <span class="h">
            {publicBroken.length ? (
              <span class="api-crit">{plural(publicBroken.length, 'export retiré encore utilisé', 'exports retirés encore utilisés')}</span>
            ) : publicRisky.length ? (
              <span class="api-warn">{plural(publicRisky.length, 'signature à vérifier', 'signatures à vérifier')}</span>
            ) : (
              `${plural(publicUsed.length, 'symbole importé', 'symboles importés')} ailleurs`
            )}
          </span>
        </div>
      </div>

      {findings.length > 0 && (
        <Card title="Points d’attention" icon="warning" flush actions={<Count n={findings.length} severity={findings[0]?.severity} />}>
          <Findings findings={findings} />
        </Card>
      )}

      <section class="api-section" aria-labelledby="api-specs-title">
        <h2 id="api-specs-title" class="api-section-title">
          <Icon name="api" />
          Contrats
          <Count n={shownSpecs.length} />
        </h2>
        {shownSpecs.length ? (
          shownSpecs.map((s) => <SpecCard key={s.file} spec={s} breakingOnly={breakingOnly} />)
        ) : (
          <Card>
            <Empty icon="ok" title={breakingOnly && specs.length ? 'Aucun changement cassant dans les contrats' : 'Aucun contrat d’API modifié'}>
              {breakingOnly && specs.length ? 'Les contrats modifiés restent compatibles pour les clients existants.' : 'Ni fichier OpenAPI / Swagger, ni schéma GraphQL, ni fichier Protobuf dans cette PR.'}
            </Empty>
          </Card>
        )}
      </section>

      <Card title="Endpoints du code" icon="link" flush actions={<span class="muted small">déclarés dans les fichiers modifiés (Express, NestJS, Next.js, FastAPI, Django, Spring, Rails, Go…)</span>}>
        {shownEndpoints.length ? (
          <EndpointsTable endpoints={shownEndpoints} />
        ) : (
          <Empty icon="ok" title={breakingOnly && endpoints.length ? 'Aucun endpoint retiré' : 'Aucun endpoint ajouté, retiré ou modifié'} />
        )}
      </Card>

      <Card
        title="API publique des modules"
        icon="layers"
        flush
        actions={
          !breakingOnly && publicUsed.length > 0 && publicUsed.length < publicApi.length ? (
            <div class="seg" role="group" aria-label="Symboles affichés">
              <button type="button" aria-pressed={scope === 'used'} onClick={() => setScope('used')}>
                Importés ailleurs ({fmt(publicUsed.length)})
              </button>
              <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
                Tous ({fmt(publicApi.length)})
              </button>
            </div>
          ) : (
            <span class="muted small">symboles exportés ajoutés, retirés ou dont la déclaration change</span>
          )
        }
      >
        {shownPublic.length ? (
          <PublicApiTable items={shownPublic} />
        ) : (
          <Empty icon="ok" title={breakingOnly && publicApi.length ? 'Aucun export retiré ou incompatible encore utilisé' : 'Aucun symbole exporté modifié'} />
        )}
      </Card>
    </div>
  );
}
