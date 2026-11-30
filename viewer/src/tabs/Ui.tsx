import { useMemo, useRef, useState } from 'preact/hooks';
import type { Screenshot, UiComponent, UiResult, UiRoute, UiStyleChange, UiToken } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Callout, Card, Count, Empty, FileLink, Findings, PageHead, Stat, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import { href, navigate } from '../router';
import type { TabProps } from './types';
import { Compare, isMode, Regions, SHOT_BADGE, SHOT_LABEL, ShotImg, type Mode } from './ui/Compare';
import { fmtMismatch, isColor, isDifferent, ROUTE_FILTERS, routeMatches, routeTree, thumbAspect, thumbOffset, treeRowKey, viewportsOf, type RouteFilter } from './ui/model';
import './Ui.css';

const ROUTE_LABEL: Record<UiRoute['status'], string> = { added: 'Ajoutée', modified: 'Modifiée', deleted: 'Supprimée', impacted: 'Impactée' };

// ───────────────────────────── Chiffres clés ─────────────────────────────

function KeyFigures({ ui }: { ui: UiResult }) {
  const count = (s: UiRoute['status'][]) => ui.routes.filter((r) => s.includes(r.status)).length;
  const routeHint = [
    count(['modified', 'added']) && plural(count(['modified', 'added']), 'modifiée'),
    count(['impacted']) && plural(count(['impacted']), 'indirecte'),
    count(['deleted']) && plural(count(['deleted']), 'supprimée'),
  ].filter(Boolean);
  const propsChanged = ui.components.filter((c) => c.propsAdded.length || c.propsRemoved.length).length;
  const added = ui.components.filter((c) => c.status === 'added').length;
  const compHint = [added && plural(added, 'nouveau', 'nouveaux'), propsChanged && `${fmt(propsChanged)} API de props modifiée${propsChanged > 1 ? 's' : ''}`].filter(Boolean);
  const tokens = ui.styles.reduce((n, s) => n + s.tokens.length, 0);
  const diff = ui.screenshots.filter(isDifferent);
  const worst = Math.max(0, ...diff.map((s) => s.mismatch));
  return (
    <div class="grid grid-4">
      <Stat label="Pages concernées" value={fmt(ui.routes.length)} hint={routeHint.join(' · ') || 'aucune page détectée'} />
      <Stat label="Composants" value={fmt(ui.components.length)} hint={compHint.join(' · ') || (ui.components.length ? 'modifiés' : '—')} />
      <Stat label="Feuilles de style" value={fmt(ui.styles.length)} hint={tokens ? plural(tokens, 'variable modifiée', 'variables modifiées') : ui.styles.length ? 'sélecteurs touchés' : '—'} />
      <Stat
        label="Captures différentes"
        value={ui.screenshots.length ? `${fmt(diff.length)} / ${fmt(ui.screenshots.length)}` : '—'}
        hint={ui.screenshots.length ? (worst ? `écart max ${fmtMismatch(worst)}` : 'rendu identique') : 'captures non fournies'}
      />
    </div>
  );
}

// ───────────────────────────── Galerie ─────────────────────────────

function ShotCard({ shot, aspect, onOpen }: { shot: Screenshot; aspect: number; onOpen: () => void }) {
  const src = shot.head ?? shot.base;
  const sized = shot.width > 0 && shot.height > 0;
  const sub =
    shot.status === 'changed'
      ? `${fmtMismatch(shot.mismatch)} des pixels · ${plural(shot.regions.length, 'zone')}`
      : shot.status === 'added'
        ? 'Nouvelle page'
        : shot.status === 'removed'
          ? (shot.error ?? 'Absente du head')
          : 'Rendu identique';
  return (
    <button type="button" class={`ui-shot ${shot.status}`} onClick={onOpen} aria-label={`Comparer ${shot.route} (${shot.viewport}) : ${SHOT_LABEL[shot.status]}`}>
      <span class="ui-thumb" style={{ aspectRatio: String(aspect) }}>
        {src ? (
          <span
            class="ui-thumb-inner"
            style={sized ? { aspectRatio: `${shot.width} / ${shot.height}`, transform: `translateY(-${thumbOffset(shot, aspect)}%)` } : undefined}
          >
            <ShotImg src={src} shot={shot} alt="" />
            {shot.head && <Regions shot={shot} />}
          </span>
        ) : (
          <span class="ui-missing">
            <Icon name="image" size={22} />
            Aucune image
          </span>
        )}
      </span>
      <span class="ui-shot-meta">
        <code class="truncate" title={shot.route}>
          {shot.route}
        </code>
        <StatusBadge status={SHOT_BADGE[shot.status]} label={SHOT_LABEL[shot.status]} />
      </span>
      <span class={`ui-shot-sub ${shot.error ? 'err' : ''}`}>{sub}</span>
    </button>
  );
}

function Gallery(props: { shots: Screenshot[]; viewport: string; viewports: string[]; onViewport: (v: string) => void; onOpen: (s: Screenshot, list: Screenshot[]) => void }) {
  const inViewport = props.shots.filter((s) => s.viewport === props.viewport);
  const different = inViewport.filter(isDifferent);
  const [onlyDiff, setOnlyDiff] = useState(true);
  const showDiff = onlyDiff && different.length > 0;
  const visible = showDiff ? different : inViewport;
  // Même proportion pour toutes les vignettes d'un viewport : la grille reste alignée.
  const aspect = thumbAspect(inViewport);
  return (
    <Card
      title="Captures d’écran"
      icon="image"
      actions={
        <>
          {different.length > 0 && different.length < inViewport.length && (
            <div class="seg" role="group" aria-label="Captures affichées">
              <button type="button" aria-pressed={showDiff} onClick={() => setOnlyDiff(true)}>
                Différentes <span class="count">{different.length}</span>
              </button>
              <button type="button" aria-pressed={!showDiff} onClick={() => setOnlyDiff(false)}>
                Toutes <span class="count">{inViewport.length}</span>
              </button>
            </div>
          )}
          {props.viewports.length > 1 && (
            <div class="seg" role="group" aria-label="Viewport">
              {props.viewports.map((v) => (
                <button type="button" key={v} aria-pressed={v === props.viewport} onClick={() => props.onViewport(v)}>
                  {v}
                </button>
              ))}
            </div>
          )}
        </>
      }
    >
      {visible.length ? (
        <div class="ui-gallery">
          {visible.map((s) => (
            <ShotCard key={s.id} shot={s} aspect={aspect} onOpen={() => props.onOpen(s, visible)} />
          ))}
        </div>
      ) : (
        <Empty title="Aucune capture pour ce viewport" />
      )}
      {!different.length && inViewport.length > 0 && <p class="muted small ui-note">Toutes les pages capturées s’affichent à l’identique entre la base et la PR.</p>}
    </Card>
  );
}

function HowToCapture() {
  return (
    <Callout>
      <strong>Aucune capture d’écran dans ce rapport.</strong> Pour comparer visuellement les pages avant / après, démarrez l’application sur chaque
      version puis :
      <pre class="ui-cmd">
        <code>
          {[
            'diffboard report --json pr.json                    # repère les pages impactées',
            'diffboard capture --url http://localhost:3000 --out shots/base --from pr.json   # sur la base',
            'diffboard capture --url http://localhost:3000 --out shots/head --from pr.json   # sur la PR',
            'diffboard report --shots-base shots/base --shots-head shots/head',
          ].join('\n')}
        </code>
      </pre>
      <span class="small muted">Viewports, délai, éléments masqués et paramètres des routes dynamiques se règlent dans « ui » de .diffboard/config.yml.</span>
    </Callout>
  );
}

// ───────────────────────────── Pages ─────────────────────────────

function Via({ route }: { route: UiRoute }) {
  if (!route.via.length) return <span class="muted">—</span>;
  const shown = route.via.slice(0, 3);
  const more = (route.viaTotal ?? route.via.length) - shown.length;
  return (
    <span class="ui-via">
      {shown.map((f) => (
        <FileLink key={f} path={f} short />
      ))}
      {more > 0 && (
        <span class="muted small" title={route.via.slice(3).join('\n')}>
          +{fmt(more)}
        </span>
      )}
    </span>
  );
}

function Pages(props: { ui: UiResult; shotFor: (route: string) => Screenshot | undefined; onOpen: (s: Screenshot) => void }) {
  const { routes } = props.ui;
  const [filter, setFilter] = useState<RouteFilter>('all');
  const filters = ROUTE_FILTERS.map((f) => ({ ...f, n: routes.filter(f.test).length })).filter((f) => f.id === 'all' || f.n > 0);
  const active = filters.find((f) => f.id === filter) ?? filters[0];
  const rows = useMemo(() => routeTree(routes.filter(active.test)), [routes, active.id]);
  if (!routes.length) {
    return (
      <Card title="Pages" icon="ui">
        <Empty icon="ui" title="Aucune page détectée">
          DiffBoard reconnaît les conventions de Next.js (app/ et pages/), Nuxt, SvelteKit, Remix, Astro, les routes déclarées avec React Router ou Vue
          Router et les pages HTML statiques.
        </Empty>
      </Card>
    );
  }
  return (
    <Card
      title={
        <>
          Pages <Count n={routes.length} />
        </>
      }
      icon="ui"
      flush
      actions={
        filters.length > 2 && (
          <div class="seg" role="group" aria-label="Filtrer les pages">
            {filters.map((f) => (
              <button type="button" key={f.id} aria-pressed={f.id === active.id} onClick={() => setFilter(f.id)}>
                {f.label} <span class="count">{f.n}</span>
              </button>
            ))}
          </div>
        )
      }
    >
      <div class="scroll">
        <table class="table ui-routes">
          <thead>
            <tr>
              <th>Page</th>
              <th>Statut</th>
              <th>Fichier</th>
              <th>À l’origine</th>
              <th>
                <span class="ui-sr">Capture</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const r = row.route;
              const shot = r && r.status !== 'deleted' ? props.shotFor(r.route) : undefined;
              return (
                <tr key={treeRowKey(row)} class={r ? r.status : 'ui-folder'}>
                  <td>
                    <span class="ui-tree" style={{ paddingLeft: `${row.depth * 18}px` }}>
                      {row.depth > 0 && <span class="ui-tree-guide" aria-hidden="true" />}
                      {r?.app && (
                        <span class="ui-app" title={`Application ${r.app}`}>
                          {r.app}
                        </span>
                      )}
                      <code title={row.path}>{row.label}</code>
                    </span>
                  </td>
                  <td>{r && <StatusBadge status={r.status} label={ROUTE_LABEL[r.status]} />}</td>
                  <td>{r && <FileLink path={r.file} />}</td>
                  <td>{r && <Via route={r} />}</td>
                  <td class="ui-cell-shot">
                    {shot && (
                      <button type="button" class="btn icon" onClick={() => props.onOpen(shot)} aria-label={`Voir la capture de ${r!.route}`} title="Voir la capture">
                        <Icon name="image" size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ───────────────────────────── Composants ─────────────────────────────

function RouteChips({ routes, max = 4 }: { routes: string[]; max?: number }) {
  if (!routes.length) return <span class="muted small">aucune page détectée</span>;
  return (
    <span class="ui-chips">
      {routes.slice(0, max).map((r) => (
        <code class="tag" key={r}>
          {r}
        </code>
      ))}
      {routes.length > max && (
        <span class="muted small" title={routes.slice(max).join('\n')}>
          +{fmt(routes.length - max)}
        </span>
      )}
    </span>
  );
}

function Components({ components }: { components: UiComponent[] }) {
  if (!components.length) return null;
  return (
    <Card
      title={
        <>
          Composants <Count n={components.length} />
        </>
      }
      icon="layers"
      flush
    >
      <div class="scroll">
        <table class="table">
          <thead>
            <tr>
              <th>Composant</th>
              <th>Statut</th>
              <th>Props</th>
              <th>Utilisé par</th>
            </tr>
          </thead>
          <tbody>
            {components.map((c) => (
              <tr key={`${c.file}#${c.name}`}>
                <td>
                  <div class="ui-comp">
                    <strong>{c.name}</strong>
                    <FileLink path={c.file} />
                    {c.oldFile && <span class="muted small">renommé depuis {c.oldFile}</span>}
                  </div>
                </td>
                <td>
                  <StatusBadge status={c.status} />
                </td>
                <td>
                  {c.propsAdded.length || c.propsRemoved.length ? (
                    <span class="ui-chips">
                      {c.propsRemoved.map((p) => (
                        <span class="ui-prop del" key={`-${p}`} title="Prop retirée">
                          −{p}
                        </span>
                      ))}
                      {c.propsAdded.map((p) => (
                        <span class="ui-prop add" key={`+${p}`} title={c.status === 'added' ? 'Prop du nouveau composant' : 'Prop ajoutée'}>
                          +{p}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span class="muted">—</span>
                  )}
                </td>
                <td>
                  <RouteChips routes={c.usedBy} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ───────────────────────────── Styles ─────────────────────────────

function TokenValue({ value }: { value?: string }) {
  if (value === undefined) return <span class="muted">—</span>;
  return (
    <span class="ui-value">
      {isColor(value) && <span class="ui-swatch" style={{ '--sw': value }} aria-hidden="true" />}
      <code title={value}>{value}</code>
    </span>
  );
}

function TokenRow({ t }: { t: UiToken }) {
  const state = t.before === undefined ? 'added' : t.after === undefined ? 'deleted' : undefined;
  return (
    <tr>
      <td>
        <code class="ui-token">{t.name}</code>
        {state && <StatusBadge status={state} label={state === 'added' ? 'Ajoutée' : 'Supprimée'} />}
      </td>
      <td>{t.scope ? <code class="tag">{t.scope}</code> : <span class="muted small">racine</span>}</td>
      <td>
        <TokenValue value={t.before} />
      </td>
      <td class="ui-arrow" aria-hidden="true">
        →
      </td>
      <td>
        <TokenValue value={t.after} />
      </td>
    </tr>
  );
}

function StyleBlock({ s }: { s: UiStyleChange }) {
  return (
    <section class="ui-style">
      <header class="row wrap">
        <FileLink path={s.file} />
        <StatusBadge status={s.status} />
        <span class="spacer" />
        {s.usedBy?.length ? (
          <span class="muted small" title={s.usedBy.join('\n')}>
            chargée par {plural(s.usedBy.length, 'page')}
          </span>
        ) : null}
      </header>
      {s.tokens.length > 0 && (
        <div class="scroll">
          <table class="table ui-tokens">
            <thead>
              <tr>
                <th>Variable</th>
                <th>Portée</th>
                <th>Avant</th>
                <th aria-hidden="true" />
                <th>Après</th>
              </tr>
            </thead>
            <tbody>
              {s.tokens.map((t) => (
                <TokenRow key={`${t.scope}|${t.name}`} t={t} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.selectors.length > 0 ? (
        <div class="ui-selectors">
          <span class="ui-label">Sélecteurs touchés</span>
          {s.selectors.map((sel) => (
            <code class="tag" key={sel}>
              {sel}
            </code>
          ))}
        </div>
      ) : (
        !s.tokens.length && <p class="muted small">Aucun sélecteur identifiable (fichier ajouté vide, supprimé ou syntaxe non reconnue).</p>
      )}
    </section>
  );
}

function Styles({ styles }: { styles: UiStyleChange[] }) {
  if (!styles.length) return null;
  return (
    <Card
      title={
        <>
          Styles <Count n={styles.length} />
        </>
      }
      icon="layers"
      flush
    >
      {styles.map((s) => (
        <StyleBlock key={s.file} s={s} />
      ))}
    </Card>
  );
}

// ───────────────────────────── Onglet ─────────────────────────────

export function UiTab({ report, route }: TabProps) {
  const ui = report.ui;
  const shots = ui.screenshots;
  const viewports = useMemo(() => viewportsOf(shots), [shots]);
  const [viewport, setViewport] = useState(() => (viewports.includes('desktop') ? 'desktop' : (viewports[0] ?? '')));
  const listRef = useRef<Screenshot[]>([]);
  const openedHere = useRef(false);

  const current = shots.find((s) => s.id === route.params.get('shot'));
  const rawMode = route.params.get('mode');
  const mode: Mode = isMode(rawMode) ? rawMode : 'side';
  const touched = ui.routes.length + ui.components.length + ui.styles.length + shots.length > 0;

  const open = (s: Screenshot, list?: Screenshot[]) => {
    listRef.current = list ?? shots.filter((x) => x.viewport === s.viewport);
    openedHere.current = true;
    navigate('ui', { shot: s.id, mode: rawMode ?? undefined });
  };
  // Navigation dans le comparateur : remplace l'entrée d'historique (« Précédent » referme le comparateur).
  const replace = (params: Record<string, string | undefined>) => location.replace(href('ui', params));
  const close = () => {
    if (openedHere.current) {
      openedHere.current = false;
      history.back();
    } else replace({});
  };
  // Capture d'une page : route identique, sinon route concrète du motif (`/products/1` pour `/products/[id]`)
  // qui n'est pas elle-même une page connue (`/[slug]` ne doit pas récupérer la capture de `/products`).
  // ponytail: une capture n'a pas d'application ; en monorepo, deux pages de même URL partagent la capture, ajouter `Screenshot.app` si besoin.
  const shotFor = (r: string) => {
    const norm = (x: string) => x.replace(/\/+$/, '') || '/';
    const exact = shots.filter((s) => norm(s.route) === norm(r));
    const all = exact.length ? exact : shots.filter((s) => routeMatches(r, s.route) && !ui.routes.some((x) => x.route === s.route));
    return all.find((s) => s.viewport === viewport) ?? all[0];
  };
  const list = current && listRef.current.some((s) => s.id === current.id) ? listRef.current : shots.filter((s) => !current || s.viewport === current.viewport);
  // Affichés aussi sur l'état vide : erreur d'analyseur, captures ignorées faute de manifest valide…
  const attention = ui.findings.length > 0 && (
    <Card
      title={
        <>
          Points d’attention <Count n={ui.findings.length} severity={ui.findings.some((f) => f.severity === 'critical') ? 'critical' : ui.findings.some((f) => f.severity === 'warning') ? 'warning' : 'none'} />
        </>
      }
      icon="warning"
      flush
    >
      <Findings findings={ui.findings} />
    </Card>
  );

  return (
    <div class="page ui-page">
      <PageHead
        title="Interface"
        description="Pages, composants et styles touchés par la PR — directement ou via le graphe d’imports — et comparaison visuelle avant / après des captures d’écran."
        actions={ui.frameworks.map((f) => (
          <span class="tag" key={f}>
            {f}
          </span>
        ))}
      />

      {!touched ? (
        <>
          {attention}
          <Card>
            <Empty icon="ui" title="Aucun impact sur l’interface">
              Aucune page, aucun composant ni aucune feuille de style n’est touché par cette PR.
              {ui.frameworks.length ? ` Frameworks détectés : ${ui.frameworks.join(', ')}.` : ''}
            </Empty>
          </Card>
        </>
      ) : (
        <>
          <KeyFigures ui={ui} />
          {attention}
          {shots.length ? <Gallery shots={shots} viewport={viewport} viewports={viewports} onViewport={setViewport} onOpen={open} /> : <HowToCapture />}
          <Pages ui={ui} shotFor={shotFor} onOpen={(s) => open(s)} />
          <Components components={ui.components} />
          <Styles styles={ui.styles} />
        </>
      )}

      {current && (
        <Compare
          shot={current}
          list={list}
          all={shots}
          mode={mode}
          onMode={(m) => replace({ shot: current.id, mode: m })}
          onOpen={(s) => replace({ shot: s.id, mode: rawMode ?? undefined })}
          onClose={close}
        />
      )}
    </div>
  );
}
