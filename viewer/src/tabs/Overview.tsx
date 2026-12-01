import type { ComponentChildren } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import type { ArchitectureResult, DatabaseResult, DbTable, FileChange, Finding, Report, Risk, Screenshot, UiResult } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Empty, PageHead, StatusBadge } from '../components/ui';
import { fmt, pct, plural, RISK_LABEL, splitPath } from '../format';
import { findingInLens, useLens } from '../lens';
import { href } from '../router';
import { Alerts, Legend } from './Architecture';
import { displayableModules, moduleElements, parseCyId, selectionCyId, visibleModules, type Selection } from './architecture/elements';
import { Graph, type GraphApi } from './architecture/Graph';
import { EdgePanel, ModulePanel, TouchedList, type ArchIndex } from './architecture/Inspector';
import { SpectrumFindingList } from './files/FindingList';
import { collectFindings } from './files/model';
import type { TabProps } from './types';
import './Overview.css';
import { tr } from '../../../src/i18n.js';

// Vue d'ensemble : la « carte » de la PR, lue de haut en bas comme les couches de l'application —
// ce que voient les utilisateurs (écrans), la structure du code (modules), ce que stocke la base (tables).
// Le sélecteur Avant / Après rejoue les trois calques sur la base de la PR.

type Moment = 'base' | 'head';

/** Au-delà, la carte n'affiche que l'impact (modules touchés + voisins directs), comme la section Architecture. */
const IMPACT_ONLY_THRESHOLD = 12;
const SHOTS_SHOWN = 4;
const ROUTES_SHOWN = 8;
const COLUMNS_SHOWN = 7;

/**
 * Architecture telle qu'elle était sur la base : sans les modules ni les dépendances ajoutés, sans statut de
 * changement. Nombre de fichiers approché : celui du head, moins les fichiers ajoutés, plus les fichiers supprimés.
 */
export function baseArchitecture(arch: ArchitectureResult, files: FileChange[]): ArchitectureResult {
  const delta = new Map<string, number>();
  for (const f of files) if (f.status === 'added' || f.status === 'deleted') delta.set(f.module, (delta.get(f.module) ?? 0) + (f.status === 'added' ? -1 : 1));
  return {
    ...arch,
    modules: arch.modules
      .filter((m) => m.status !== 'added')
      .map((m) => ({ ...m, status: 'unchanged', fileCount: Math.max(0, m.fileCount + (delta.get(m.id) ?? 0)), additions: 0, deletions: 0, changedFiles: [], impactedBy: [], findingIds: [] })),
    edges: arch.edges.filter((e) => e.status !== 'added').map((e) => ({ ...e, status: 'unchanged', newImports: undefined, removedImports: undefined })),
    newCycles: [],
  };
}

function LayerHead(props: { kind: 'ui' | 'arch' | 'db'; label: string; title: string; id: string; link: string; linkLabel: string; children?: ComponentChildren }) {
  return (
    <header class="ov-layer-head">
      <div class="ov-layer-title">
        <span class={`ov-layer-k ${props.kind}`}>{props.label}</span>
        <h3 id={props.id}>{props.title}</h3>
      </div>
      <div class="row wrap">
        {props.children}
        <a class="small row ov-layer-link" href={props.link}>
          {props.linkLabel} <Icon name="chevron" size={13} />
        </a>
      </div>
    </header>
  );
}

// ───────────────────────────── Écrans ─────────────────────────────

const mismatch = (r: number) => (r > 0 && r < 0.01 ? tr('< 1 %', '<1%') : pct(r));

/** Rapport largeur / hauteur des miniatures (`.ov-shot-frame`). */
const FRAME_RATIO = 16 / 10;

/**
 * Cadrage de la miniature sur les zones modifiées (même cadre avant et après) : fenêtre au ratio de la miniature qui
 * couvre leur enveloppe avec une marge, zoom ×4 au plus ; sans zone, le haut de la page. Styles de `.ov-shot-canvas`.
 */
export function shotFocus(s: Pick<Screenshot, 'width' | 'height' | 'regions'>): { width: string; transform?: string } {
  if (!s.width || !s.height || !s.regions.length) return { width: '100%' };
  const x0 = Math.min(...s.regions.map((r) => r.x));
  const y0 = Math.min(...s.regions.map((r) => r.y));
  const x1 = Math.max(...s.regions.map((r) => r.x + r.w));
  const y1 = Math.max(...s.regions.map((r) => r.y + r.h));
  const vw = Math.min(s.width, Math.max((x1 - x0) * 1.3, (y1 - y0) * 1.3 * FRAME_RATIO, s.width / 4));
  const vh = vw / FRAME_RATIO;
  const x = Math.min(Math.max(0, (x0 + x1) / 2 - vw / 2), s.width - vw);
  const y = Math.max(0, Math.min((y0 + y1) / 2 - vh / 2, s.height - vh));
  const pc = (n: number) => `${Math.round(n * 1000) / 1000}%`;
  return { width: pc((s.width / vw) * 100), transform: `translate(-${pc((x / s.width) * 100)}, -${pc((y / s.height) * 100)})` };
}

function ShotThumb({ s, moment }: { s: Screenshot; moment: Moment }) {
  const src = moment === 'base' ? s.base : s.head;
  const missing = s.error
    ? tr('Capture impossible', 'Capture failed')
    : moment === 'base'
      ? tr('Page absente avant la PR', 'Page absent before the PR')
      : tr('Page supprimée par la PR', 'Page removed by the PR');
  const sized = s.width > 0 && s.height > 0;
  return (
    <a class="ov-shot" href={href('ui', { shot: s.id })} aria-label={tr(`Comparer ${s.route} avant et après`, `Compare ${s.route} before and after`)}>
      <span class="ov-shot-frame">
        <span class="ov-shot-canvas" style={sized ? { aspectRatio: `${s.width} / ${s.height}`, ...shotFocus(s) } : undefined}>
          {src && !s.error ? <img src={src} alt="" loading="lazy" /> : <span class="ov-shot-missing small">{missing}</span>}
          {moment === 'head' && src && sized &&
            s.regions.map((r, i) => (
              <i
                key={i}
                class="ov-shot-region"
                style={{ left: `${(r.x / s.width) * 100}%`, top: `${(r.y / s.height) * 100}%`, width: `${(r.w / s.width) * 100}%`, height: `${(r.h / s.height) * 100}%` }}
              />
            ))}
        </span>
      </span>
      <span class="ov-shot-meta">
        <code class="truncate">{s.route}</code>
        <span class="ov-shot-pct">{s.status === 'added' ? tr('nouvelle page', 'new page') : s.status === 'removed' ? tr('page retirée', 'page removed') : mismatch(s.mismatch)}</span>
      </span>
    </a>
  );
}

function ScreensLayer({ ui, headline, moment }: { ui: UiResult; headline: string; moment: Moment }) {
  const changed = ui.screenshots.filter((s) => s.status !== 'unchanged');
  const viewport = changed.some((s) => s.viewport === 'desktop') ? 'desktop' : changed[0]?.viewport;
  const shots = changed.filter((s) => s.viewport === viewport);
  return (
    <section class="card ov-layer" aria-labelledby="ov-ui-title">
      <LayerHead kind="ui" label={tr('Écrans', 'Screens')} title={headline} id="ov-ui-title" link={href('ui')} linkLabel={tr('Comparer en détail', 'Compare in detail')} />
      {shots.length ? (
        <ul class="ov-shots">
          {shots.slice(0, SHOTS_SHOWN).map((s) => (
            <li key={s.id}>
              <ShotThumb s={s} moment={moment} />
            </li>
          ))}
          {shots.length > SHOTS_SHOWN && (
            <li class="ov-shots-more">
              <a class="btn" href={href('ui')}>
                {tr(`+${fmt(shots.length - SHOTS_SHOWN)} pages`, `+${fmt(shots.length - SHOTS_SHOWN)} pages`)}
              </a>
            </li>
          )}
        </ul>
      ) : (
        <>
          <ul class="ov-routes">
            {ui.routes.slice(0, ROUTES_SHOWN).map((r) => (
              <li key={`${r.app ?? ''}:${r.route}`}>
                <a class="ov-route" href={href('ui')}>
                  <span class="ov-route-top">
                    <code class="truncate">{r.route}</code>
                    <StatusBadge status={r.status} />
                  </span>
                  {r.app && <span class="muted small mono truncate">{r.app}</span>}
                  {r.via.length > 0 && (
                    <span class="muted small truncate" title={r.via.join('\n')}>
                      via {r.via.slice(0, 2).map((v) => splitPath(v).name).join(', ')}
                      {(r.viaTotal ?? r.via.length) > 2 ? ` +${fmt((r.viaTotal ?? r.via.length) - 2)}` : ''}
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
          <p class="muted small ov-layer-note">
            {tr('Aucune capture d’écran dans ce rapport : ', 'No screenshot in this report: ')}
            <a href={href('ui')}>{tr('activez les captures', 'enable screenshots')}</a>
            {tr(' pour comparer chaque page avant et après.', ' to compare each page before and after.')}
          </p>
        </>
      )}
    </section>
  );
}

// ───────────────────────────── Modules ─────────────────────────────

function ModulesLayer({ report, moment }: { report: Report; moment: Moment }) {
  const arch = report.architecture;
  const idx = useMemo<ArchIndex>(
    () => ({ arch, modules: new Map(arch.modules.map((m) => [m.id, m])), files: new Map(report.files.map((f) => [f.path, f])), findings: new Map(arch.findings.map((f) => [f.id, f])) }),
    [report],
  );
  const displayable = useMemo(() => displayableModules(arch), [arch]);
  const touched = displayable.some((m) => m.status !== 'unchanged');
  const visible = useMemo(() => visibleModules(arch, touched && displayable.length > IMPACT_ONLY_THRESHOLD), [arch, touched, displayable]);
  const base = useMemo(() => baseArchitecture(arch, report.files), [arch, report.files]);
  // La base reprend la disposition du head : seuls les statuts et les dépendances ajoutées changent à la bascule.
  const graph = useMemo(() => (moment === 'base' ? moduleElements(base, visible, arch) : moduleElements(arch, visible)), [moment, base, arch, visible]);
  const [sel, setSel] = useState<Selection>(undefined);
  const api = useRef<GraphApi | null>(null);
  if (!displayable.length) return null;

  const select = (s: Selection) => setSel(s?.kind === 'file' ? undefined : s);
  const panelModule = sel?.kind === 'module' ? idx.modules.get(sel.id) : undefined;
  const panelEdge = sel?.kind === 'edge' ? arch.edges.find((e) => e.from === sel.from && e.to === sel.to) : undefined;
  const headline = report.summary.spectra.architecture?.headline || tr('Modules de la cartographie', 'Modules of the map');
  return (
    <section class="card ov-layer ov-layer-flush" aria-labelledby="ov-arch-title">
      <LayerHead kind="arch" label="Architecture" title={headline} id="ov-arch-title" link={href('architecture')} linkLabel={tr('Zoom sur les fichiers', 'Zoom into files')}>
        {visible.size < displayable.length && <span class="muted small">{tr(`${fmt(visible.size)} modules sur ${fmt(displayable.length)}`, `${fmt(visible.size)} of ${fmt(displayable.length)} modules`)}</span>}
      </LayerHead>
      {moment === 'head' && <Alerts idx={idx} onSelect={select} />}
      <div class="arch-stage" style={{ '--arch-h': `clamp(400px, ${Math.round(graph.height + 56)}px, 72vh)` }}>
        <div class="arch-canvas-wrap">
          <Graph
            elements={graph.elements}
            layout="preset"
            selected={selectionCyId(sel)}
            onSelect={(id) => select(id ? parseCyId(id) : undefined)}
            apiRef={api}
            label={tr(
              `Carte de ${plural(visible.size, 'module', 'module')} et de leurs dépendances${moment === 'base' ? ', avant la PR' : ''}. Le détail est accessible au clavier depuis le panneau latéral.`,
              `Map of ${plural(visible.size, 'module', 'module')} and their dependencies${moment === 'base' ? ', before the PR' : ''}. Details are keyboard-accessible from the side panel.`,
            )}
          />
        </div>
        <aside class="arch-panel" aria-label={tr('Détail de la sélection', 'Selection details')} aria-live="polite">
          {panelModule ? <ModulePanel idx={idx} m={panelModule} onSelect={select} /> : panelEdge ? <EdgePanel idx={idx} e={panelEdge} onSelect={select} /> : <TouchedList idx={idx} onSelect={select} />}
        </aside>
      </div>
      <Legend view="modules" cycles={moment === 'head' && arch.newCycles.length > 0} />
    </section>
  );
}

// ───────────────────────────── Données ─────────────────────────────

interface Row {
  g: '+' | '−' | '~' | '';
  text: string;
  note?: string;
}

/** Après : les changements d'abord, puis les colonnes inchangées. Avant : la table telle qu'elle était. */
function tableRows(t: DbTable, moment: Moment): Row[] {
  const col = (name: string, type?: string) => (type ? `${name} ${type}` : name);
  if (moment === 'base') {
    if (t.status === 'added') return [];
    return t.columns.filter((c) => c.status !== 'added').map((c) => ({ g: '', text: col(c.previousName ?? c.name, c.status === 'modified' ? c.before : c.type) }));
  }
  if (t.status === 'dropped') return [{ g: '−', text: tr('table supprimée', 'table dropped') }];
  const changes: Row[] = [];
  for (const c of t.columns) {
    if (c.status === 'added') changes.push({ g: '+', text: col(c.name, c.type) });
    else if (c.status === 'removed') changes.push({ g: '−', text: col(c.name, c.type) });
    else if (c.status === 'modified') changes.push({ g: '~', text: c.previousName ? `${c.previousName} → ${c.name}` : c.name, note: c.before && c.after ? `${c.before} → ${c.after}` : undefined });
  }
  for (const fk of t.foreignKeys) if (fk.status !== 'unchanged') changes.push({ g: fk.status === 'added' ? '+' : '−', text: `${fk.columns.join(', ')} → ${fk.refTable}.${fk.refColumns.join(', ')}` });
  for (const ix of t.indexes) if (ix.status !== 'unchanged') changes.push({ g: ix.status === 'added' ? '+' : '−', text: `index ${ix.name}` });
  return changes.concat(t.columns.filter((c) => c.status === 'unchanged').map((c) => ({ g: '', text: col(c.name, c.type) })));
}

const GLYPH_CLASS: Record<Row['g'], string> = { '+': 'add', '−': 'del', '~': 'mod', '': '' };
const TABLE_STATUS: Record<DbTable['status'], string> = { added: tr('Nouvelle', 'New'), modified: tr('Modifiée', 'Changed'), dropped: tr('Supprimée', 'Dropped'), unchanged: tr('Inchangée', 'Unchanged') };

function TableCard({ t, moment }: { t: DbTable; moment: Moment }) {
  const rows = tableRows(t, moment);
  const shown = rows.slice(0, COLUMNS_SHOWN);
  return (
    <a class={`ov-table ${moment === 'base' ? 'base' : t.status}`} href={href('database')}>
      <span class="ov-table-head">
        <code class="truncate">{moment === 'base' && t.previousName ? t.previousName : t.name}</code>
        {moment === 'head' && <StatusBadge status={t.status} label={TABLE_STATUS[t.status]} />}
      </span>
      {rows.length ? (
        <span class="ov-table-rows">
          {shown.map((r, i) => (
            <span key={i} class={`ov-col ${GLYPH_CLASS[r.g]}`} title={r.note}>
              <span class="ov-col-g" aria-hidden="true">
                {r.g}
              </span>
              <span class="truncate">{r.text}</span>
              {r.note && <span class="ov-col-note truncate">{r.note}</span>}
            </span>
          ))}
          {rows.length > shown.length && <span class="muted small">{tr(`+${fmt(rows.length - shown.length)} autres`, `+${fmt(rows.length - shown.length)} more`)}</span>}
        </span>
      ) : (
        <span class="muted small">{tr('La table n’existe pas encore.', 'The table does not exist yet.')}</span>
      )}
    </a>
  );
}

function DataLayer({ db, headline, moment }: { db: DatabaseResult; headline: string; moment: Moment }) {
  const tables = db.tables.filter((t) => t.status !== 'unchanged');
  const sources = db.migrations.length ? db.migrations : db.schemas;
  const ops = sources.flatMap((s) => s.operations);
  const destructive = ops.filter((o) => o.destructive).length;
  const locking = ops.filter((o) => o.locking).length;
  return (
    <section class="card ov-layer" aria-labelledby="ov-db-title">
      <LayerHead kind="db" label={tr('Données', 'Data')} title={headline} id="ov-db-title" link={href('database')} linkLabel={tr('Schéma et migration en détail', 'Schema and migration in detail')}>
        {moment === 'head' && destructive > 0 && <span class="badge critical">{plural(destructive, 'opération destructive', 'destructive operation', 'opérations destructives')}</span>}
        {moment === 'head' && locking > 0 && <span class="badge warning">{plural(locking, 'verrou de table', 'table lock', 'verrous de table')}</span>}
      </LayerHead>
      {sources.length > 0 && (
        <p class="ov-layer-note mono small muted">
          {moment === 'base' ? tr('Avant ', 'Before ') : ''}
          {sources.map((s) => s.file).join(' · ')}
        </p>
      )}
      {tables.length > 0 && (
        <ul class="ov-tables">
          {tables.map((t) => (
            <li key={t.name}>
              <TableCard t={t} moment={moment} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ───────────────────────────── Risque et points d'attention ─────────────────────────────

/** Le score seul figure dans le commentaire de PR : ici, ses facteurs et leur justification. */
function RiskCard({ risk }: { risk: Risk }) {
  const sum = risk.factors.reduce((n, f) => n + f.points, 0) || 1;
  return (
    <Card title={tr('Pourquoi ce risque', 'Why this risk')} icon="zap" class={`ov-risk risk-${risk.level}`}>
      <div class="ov-risk-head">
        <div class={`risk-ring risk-${risk.level}`} style={{ '--p': risk.score }} role="img" aria-label={tr(`Score de risque : ${risk.score} sur 100`, `Risk score: ${risk.score} out of 100`)}>
          <div>{risk.score}</div>
        </div>
        <div>
          <div class="ov-risk-level">{tr(`Risque ${RISK_LABEL[risk.level].toLowerCase()}`, `${RISK_LABEL[risk.level]} risk`)}</div>
          <div class="muted small">{tr('Score sur 100 : somme des facteurs ci-dessous (plafonnée), calculée sans LLM.', 'Score out of 100: sum of the factors below (capped), computed without an LLM.')}</div>
        </div>
      </div>
      {risk.factors.length ? (
        <ul class="ov-factors">
          {risk.factors.map((f) => (
            <li key={f.id}>
              <div class="ov-factor-top">
                <span>{f.label}</span>
                <span class="num muted">+{f.points}</span>
              </div>
              <div class="ov-bar" aria-hidden="true">
                <i style={{ width: `${(f.points / sum) * 100}%` }} />
              </div>
              {f.detail && <div class="ov-factor-detail">{f.detail}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <p class="muted small ov-risk-none">
          {tr('Aucun facteur de risque notable : petite PR, hors zones critiques, sans constat bloquant.', 'No notable risk factor: small PR, outside critical areas, no blocking finding.')}
        </p>
      )}
    </Card>
  );
}


const ATTENTION_LIMIT = 8;

function Attention({ findings }: { findings: Finding[] }) {
  const [all, setAll] = useState(false);
  const important = findings.filter((f) => f.severity === 'critical' || f.severity === 'warning');
  const critical = important.filter((f) => f.severity === 'critical').length;
  const infos = findings.length - important.length;
  const shown = all ? important : important.slice(0, ATTENTION_LIMIT);
  return (
    <Card
      title={tr('Points d’attention', 'Points of attention')}
      icon="warning"
      class="ov-attention"
      flush
      actions={
        important.length ? (
          <span class="row small muted">
            {critical > 0 && (
              <span class="row" style={{ gap: 5 }}>
                <i class="dot critical" />
                {plural(critical, 'critique', 'critical', 'critiques', 'critical')}
              </span>
            )}
            {important.length - critical > 0 && (
              <span class="row" style={{ gap: 5 }}>
                <i class="dot warning" />
                {plural(important.length - critical, 'avertissement', 'warning')}
              </span>
            )}
          </span>
        ) : undefined
      }
    >
      {important.length ? (
        <>
          <SpectrumFindingList findings={shown} />
          {important.length > ATTENTION_LIMIT && (
            <div class="ov-more">
              <button type="button" class="btn" aria-expanded={all} onClick={() => setAll(!all)}>
                <Icon name={all ? 'minus' : 'plus'} size={14} />
                {all ? tr('Réduire', 'Collapse') : tr(`Voir tout (${fmt(important.length)})`, `See all (${fmt(important.length)})`)}
              </button>
            </div>
          )}
        </>
      ) : (
        <Empty title={tr('Aucun point d’attention', 'No points of attention')}>
          {tr('Ni constat critique ni avertissement.', 'No critical finding or warning.')}
          {infos
            ? tr(
                ` ${plural(infos, 'constat informatif', 'informational finding', 'constats informatifs')} dans les sections des spectres.`,
                ` ${plural(infos, 'constat informatif', 'informational finding', 'constats informatifs', 'informational findings')} in the spectrum sections.`,
              )
            : ''}
        </Empty>
      )}
    </Card>
  );
}

// ───────────────────────────── Section ─────────────────────────────

export function OverviewTab({ report }: TabProps) {
  const findings = useMemo(() => collectFindings(report), [report]);
  const fileByPath = useMemo(() => new Map(report.files.map((f) => [f.path, f])), [report]);
  const lens = useLens();
  const attention = useMemo(() => findings.filter((f) => findingInLens(lens, f, fileByPath)), [findings, lens, fileByPath]);
  const [moment, setMoment] = useState<Moment>('head');
  const [showUi, setShowUi] = useState(true);
  const [showDb, setShowDb] = useState(true);

  const { ui, database: db, summary } = report;
  const hasUi = ui.screenshots.some((s) => s.status !== 'unchanged') || ui.routes.length > 0;
  const hasDb = db.tables.some((t) => t.status !== 'unchanged') || db.migrations.length > 0 || db.schemas.length > 0;
  const refName = (c: Report['base']) => (c.ref && c.ref !== 'HEAD' ? c.ref : c.shortSha);

  return (
    <div class="page ov">
      <PageHead
        title={tr('Vue d’ensemble', 'Overview')}
        description={tr(
          'Ce que la PR déplace, des écrans jusqu’aux tables. Cliquez une page, un module ou une table pour aller au détail.',
          'What the PR moves, from screens down to tables. Click a page, a module or a table to go to the details.',
        )}
        actions={
          <>
            {hasUi && (
              <button type="button" class="btn" aria-pressed={showUi} onClick={() => setShowUi(!showUi)}>
                <i class="ov-layer-dot ui" aria-hidden="true" />
                {tr('Écrans', 'Screens')}
              </button>
            )}
            {hasDb && (
              <button type="button" class="btn" aria-pressed={showDb} onClick={() => setShowDb(!showDb)}>
                <i class="ov-layer-dot db" aria-hidden="true" />
                {tr('Données', 'Data')}
              </button>
            )}
            <div class="seg" role="group" aria-label={tr('Moment affiché', 'Shown moment')}>
              <button type="button" aria-pressed={moment === 'base'} onClick={() => setMoment('base')} title={refName(report.base)}>
                {tr('Avant', 'Before')}
              </button>
              <button type="button" aria-pressed={moment === 'head'} onClick={() => setMoment('head')} title={refName(report.head)}>
                {tr('Après', 'After')}
              </button>
            </div>
          </>
        }
      />
      {hasUi && showUi && <ScreensLayer ui={ui} headline={summary.spectra.ui?.headline || tr('Pages impactées', 'Impacted pages')} moment={moment} />}
      <ModulesLayer report={report} moment={moment} />
      {hasDb && showDb && <DataLayer db={db} headline={summary.spectra.database?.headline || tr('Schéma modifié', 'Schema changed')} moment={moment} />}
      <div class="ov-bottom">
        <Attention findings={attention} />
        <RiskCard risk={summary.risk} />
      </div>
    </div>
  );
}
