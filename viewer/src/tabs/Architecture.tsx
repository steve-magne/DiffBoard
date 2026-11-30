import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ArchitectureResult } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Callout, Card, Empty, Findings, PageHead, Stat } from '../components/ui';
import { fmt, plural, splitPath } from '../format';
import { href, navigate } from '../router';
import { BlastRadiusCard } from './architecture/BlastRadius';
import {
  CHANGED_STATUSES, displayableModules, fileElements, moduleElements, parseCyId, selectionCyId, visibleModules, type Selection,
} from './architecture/elements';
import { Graph, type GraphApi } from './architecture/Graph';
import { EdgePanel, FilePanel, isNewViolation, ModulePanel, moduleName, TouchedList, type ArchIndex } from './architecture/Inspector';
import type { TabProps } from './types';
import './Architecture.css';

type View = 'modules' | 'files';

/** Au-delà, la vue Modules n'affiche par défaut que l'impact (modules touchés + voisins directs). */
const IMPACT_ONLY_THRESHOLD = 12;

function selectionFromRoute(params: URLSearchParams, arch: ArchitectureResult): Selection {
  const m = params.get('m');
  return m && arch.modules.some((x) => x.id === m) ? { kind: 'module', id: m } : undefined;
}

/** Au-delà, les raccourcis sont repliés derrière un bouton « +N ». */
const MAX_ALERTS = 6;

/** Raccourcis vers ce qui mérite l'attention : règles enfreintes, cycles, zones critiques. */
function Alerts({ idx, onSelect }: { idx: ArchIndex; onSelect: (s: Selection) => void }) {
  const { arch } = idx;
  const [all, setAll] = useState(false);
  const items: { key: string; tone: 'critical' | 'warning' | 'info'; label: string; sel: Selection }[] = [];
  for (const e of arch.edges.filter(isNewViolation)) {
    const critical = idx.modules.get(e.to)?.critical;
    items.push({ key: `v:${e.from}>${e.to}`, tone: critical ? 'critical' : 'warning', label: `Règle enfreinte : ${moduleName(idx, e.from)} → ${moduleName(idx, e.to)}`, sel: { kind: 'edge', from: e.from, to: e.to } });
  }
  for (const cycle of arch.newCycles) {
    const members = new Set(cycle);
    const closing = arch.edges.find((e) => members.has(e.from) && members.has(e.to) && (e.status === 'added' || !!e.newImports));
    const names = cycle.map((id) => moduleName(idx, id));
    items.push({
      key: `c:${cycle.join(',')}`,
      tone: 'warning',
      label: `Cycle introduit : ${names.length === 2 ? names.join(' ⇄ ') : `${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`}`,
      sel: closing ? { kind: 'edge', from: closing.from, to: closing.to } : { kind: 'module', id: cycle[0] },
    });
  }
  for (const m of arch.modules.filter((x) => x.critical && CHANGED_STATUSES.has(x.status))) {
    items.push({ key: `k:${m.id}`, tone: 'info', label: `Zone critique modifiée : ${m.name}`, sel: { kind: 'module', id: m.id } });
  }
  if (!items.length) return null;
  const hidden = all ? 0 : Math.max(0, items.length - MAX_ALERTS);
  return (
    <ul class="arch-alerts" aria-label="Points d’attention">
      {items.slice(0, items.length - hidden).map((it) => (
        <li key={it.key}>
          <button type="button" class={`arch-alert ${it.tone}`} onClick={() => onSelect(it.sel)}>
            <Icon name={it.tone} size={14} />
            {it.label}
          </button>
        </li>
      ))}
      {items.length > MAX_ALERTS && (
        <li>
          <button type="button" class="arch-alert" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Réduire' : `+${fmt(hidden)} autres`}
          </button>
        </li>
      )}
    </ul>
  );
}

function Legend({ view, cycles }: { view: View; cycles: boolean }) {
  const item = (kind: 'node' | 'edge', cls: string, label: string) => (
    <span key={`${kind}-${cls}`}>
      <i class={`arch-sw ${kind} ${cls}`} />
      {label}
    </span>
  );
  const nodes =
    view === 'modules'
      ? [item('node', 'modified', 'Modifié'), item('node', 'added', 'Ajouté'), item('node', 'deleted', 'Supprimé'), item('node', 'impacted', 'Impacté'), item('node', 'unchanged', 'Inchangé')]
      : [item('node', 'modified', 'Modifié'), item('node', 'added', 'Ajouté'), item('node', 'deleted', 'Supprimé'), item('node', 'renamed', 'Renommé'), item('node', 'impacted', 'Importe un fichier modifié'), item('node', 'unchanged', 'Contexte')];
  return (
    <div class="arch-legend" aria-label="Légende">
      <div class="legend">
        <strong>{view === 'modules' ? 'Modules' : 'Fichiers'}</strong>
        {nodes}
        {view === 'modules' && (
          <span>
            <i class="arch-sw crit">!</i>
            Zone critique
          </span>
        )}
      </div>
      <div class="legend">
        <strong>Dépendances</strong>
        {item('edge', 'added', 'Nouvelle')}
        {item('edge', 'removed', 'Supprimée')}
        {item('edge', 'violation', 'Règle enfreinte')}
        {view === 'modules' && cycles && item('edge', 'cycle', 'Cycle introduit')}
        {item('edge', 'unchanged', 'Existante')}
      </div>
      <span class="muted arch-legend-help">Survol : voisinage · Clic : détail · Molette après un clic : zoom · Échap : désélectionner</span>
    </div>
  );
}

export function ArchitectureTab({ report, route }: TabProps) {
  const arch = report.architecture;
  const idx = useMemo<ArchIndex>(
    () => ({
      arch,
      modules: new Map(arch.modules.map((m) => [m.id, m])),
      files: new Map(report.files.map((f) => [f.path, f])),
      findings: new Map(arch.findings.map((f) => [f.id, f])),
    }),
    [report],
  );

  const displayable = useMemo(() => displayableModules(arch), [arch]);
  const touched = useMemo(() => displayable.filter((m) => m.status !== 'unchanged'), [displayable]);
  const hasFiles = arch.fileGraph.nodes.length > 0;

  const [view, setView] = useState<View>(route.params.get('v') === 'files' && hasFiles ? 'files' : 'modules');
  const [impactPref, setImpactPref] = useState<boolean | undefined>(undefined);
  const impactOnly = touched.length > 0 && (impactPref ?? displayable.length > IMPACT_ONLY_THRESHOLD);
  const [sel, setSel] = useState<Selection>(() => selectionFromRoute(route.params, arch));
  const routeModule = route.params.get('m');
  useEffect(() => {
    const s = selectionFromRoute(route.params, arch);
    if (s) setSel(s);
  }, [routeModule]);

  // Lien partageable vers la vue et le module affichés, sans empiler d'entrées d'historique.
  useEffect(() => {
    try {
      history.replaceState(history.state, '', href('architecture', { v: view === 'files' ? 'files' : undefined, m: sel?.kind === 'module' ? sel.id : undefined }));
    } catch {
      /* contexte sans historique modifiable (iframe isolée) */
    }
  }, [view, sel]);

  const visible = useMemo(() => visibleModules(arch, impactOnly), [arch, impactOnly]);
  const graph = useMemo(
    () => (view === 'modules' ? moduleElements(arch, visible) : { elements: fileElements(arch, (id) => moduleName(idx, id)), height: 0 }),
    [arch, visible, view, idx],
  );
  // Canevas à la hauteur du contenu (zoom ≈ 1, textes lisibles), borné par la fenêtre.
  const stageHeight =
    view === 'modules'
      ? `clamp(440px, ${Math.round(graph.height + 56)}px, 84vh)`
      : `clamp(460px, ${Math.round(160 + arch.fileGraph.nodes.length * 22)}px, 84vh)`;
  // En vue Fichiers, le graphe prend toute la largeur ; le panneau n'apparaît que pour un fichier sélectionné.
  const showPanel = view === 'modules' || sel?.kind === 'file';
  const api = useRef<GraphApi | null>(null);
  const graphRef = useRef<HTMLDivElement>(null);

  const select = (s: Selection) => {
    if (s && s.kind !== 'file') {
      // Un module ou une dépendance se lit dans la vue Modules ; on lève le filtre s'il le masque.
      const ids = s.kind === 'module' ? [s.id] : [s.from, s.to];
      if (impactOnly && ids.some((id) => !visible.has(id))) setImpactPref(false);
      if (view !== 'modules') setView('modules');
    }
    setSel(s);
  };
  const selectAndShow = (s: Selection) => {
    select(s);
    graphRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const onGraphSelect = (cyId: string | undefined) => {
    const s = cyId ? parseCyId(cyId) : undefined;
    // Fichier de la PR : on ouvre son diff. Fichier non modifié : détail dans le panneau.
    if (s?.kind === 'file' && idx.files.has(s.path)) navigate('files', { f: s.path });
    else setSel(s);
  };

  const changed = arch.modules.filter((m) => CHANGED_STATUSES.has(m.status));
  const criticalChanged = changed.filter((m) => m.critical).length;
  const impacted = arch.modules.filter((m) => m.status === 'impacted');
  const added = arch.edges.filter((e) => e.status === 'added').length;
  const removed = arch.edges.filter((e) => e.status === 'removed').length;
  const violations = arch.edges.filter(isNewViolation).length;
  const top = arch.blastRadius[0];

  const head = (
    <PageHead
      title="Architecture"
      description="Les modules de la cartographie et leurs dépendances, avant et après la PR : ce qui est modifié, ce qui est impacté par ricochet, les nouvelles dépendances et les règles d’architecture enfreintes."
      actions={
        <span class={`badge ${report.map?.source === 'file' ? 'ok' : ''}`} title="Origine de la cartographie">
          <Icon name="layers" size={13} />
          {report.map?.source === 'file' ? 'Cartographie versionnée' : 'Cartographie détectée'}
        </span>
      }
    />
  );

  if (!displayable.length) {
    return (
      <div class="page arch">
        {head}
        {/* Constats sans module affichable : erreur d'analyseur notamment. */}
        {arch.findings.length > 0 && (
          <Card title="Constats d’architecture" icon="architecture" flush actions={<span class="count">{fmt(arch.findings.length)}</span>}>
            <Findings findings={arch.findings} />
          </Card>
        )}
        <Card>
          <Empty icon="architecture" title="Aucun module à afficher">
            La cartographie ne contient aucun module avec des fichiers. Lancez « diffboard init » pour la générer, puis « diffboard map --update » quand le projet évolue.
          </Empty>
        </Card>
      </div>
    );
  }

  const panelSel = sel?.kind === 'module' ? idx.modules.get(sel.id) : undefined;
  const panelEdge = sel?.kind === 'edge' ? arch.edges.find((e) => e.from === sel.from && e.to === sel.to) : undefined;

  return (
    <div class="page arch">
      {head}

      {report.map?.source === 'auto' && (
        <Callout>
          Cartographie détectée automatiquement à partir de l’arborescence. Versionnez-la avec « diffboard init » pour nommer les modules, ordonner les couches, déclarer les
          règles de dépendance (ex. l’interface n’accède pas à la base) et les zones critiques avec leurs responsables.
        </Callout>
      )}

      <div class="grid grid-4">
        <Stat
          label="Modules modifiés"
          value={
            <>
              {fmt(changed.length)} <small class="arch-stat-of">/ {fmt(displayable.length)}</small>
            </>
          }
          hint={criticalChanged ? <span class="arch-crit-text">dont {plural(criticalChanged, 'zone critique', 'zones critiques')}</span> : 'aucune zone critique'}
        />
        <Stat label="Impactés par ricochet" value={fmt(impacted.length)} hint="importent du code modifié, sans être modifiés" />
        <Stat
          label="Dépendances entre modules"
          value={
            <span class="arch-stat-deps">
              <span class="arch-plus">+{fmt(added)}</span> <span class="arch-minus">−{fmt(removed)}</span>
            </span>
          }
          hint={
            violations || arch.newCycles.length ? (
              <span class="arch-warn-text">
                {[violations ? plural(violations, 'règle enfreinte', 'règles enfreintes') : '', arch.newCycles.length ? plural(arch.newCycles.length, 'cycle introduit', 'cycles introduits') : '']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : (
              'aucune règle enfreinte'
            )
          }
        />
        <Stat
          label="Rayon d’impact max."
          value={top ? plural(top.total, 'fichier') : '—'}
          hint={top ? <span class="mono truncate arch-stat-file" title={top.file}>{splitPath(top.file).name}</span> : 'aucun fichier modifié n’est importé'}
        />
      </div>

      {!touched.length && (
        <Callout>Aucun module n’est modifié ni impacté : la PR ne touche pas de code rattaché à la cartographie (documentation, configuration…). Le graphe montre l’architecture actuelle.</Callout>
      )}

      <div ref={graphRef} class="arch-graph-anchor">
        <Card
          title={view === 'modules' ? 'Carte des modules' : 'Fichiers modifiés et voisins'}
          icon={view === 'modules' ? 'architecture' : 'files'}
          class="arch-graph-card"
          flush
          actions={
            <>
              <div class="seg" role="group" aria-label="Niveau de détail">
                <button type="button" aria-pressed={view === 'modules'} onClick={() => setView('modules')}>
                  Modules
                </button>
                <button
                  type="button"
                  aria-pressed={view === 'files'}
                  disabled={!hasFiles}
                  title={hasFiles ? 'Fichiers de code modifiés et leurs voisins directs' : 'Aucun fichier de code modifié'}
                  onClick={() => {
                    setView('files');
                    if (sel?.kind !== 'file') setSel(undefined);
                  }}
                >
                  Fichiers
                </button>
              </div>
              {view === 'modules' && (
                <button
                  type="button"
                  class="btn"
                  aria-pressed={impactOnly}
                  disabled={!touched.length}
                  onClick={() => setImpactPref(!impactOnly)}
                  title="Modules modifiés et impactés, et leurs voisins directs"
                >
                  <Icon name="eye" size={14} />
                  Seulement l’impact
                </button>
              )}
              <div class="row arch-zoom" role="group" aria-label="Zoom">
                <button type="button" class="btn icon" onClick={() => api.current?.zoomBy(0.8)} aria-label="Dézoomer" title="Dézoomer (−)">
                  <Icon name="minus" />
                </button>
                <button type="button" class="btn icon" onClick={() => api.current?.zoomBy(1.25)} aria-label="Zoomer" title="Zoomer (+)">
                  <Icon name="plus" />
                </button>
                <button type="button" class="btn icon" onClick={() => api.current?.fit()} aria-label="Ajuster à la fenêtre" title="Ajuster (0)">
                  <Icon name="fit" />
                </button>
              </div>
            </>
          }
        >
          <Alerts idx={idx} onSelect={select} />
          <div class={`arch-stage${showPanel ? '' : ' wide'}`} style={{ '--arch-h': stageHeight }}>
            <div class="arch-canvas-wrap">
              {view === 'files' && !hasFiles ? (
                <Empty icon="files" title="Aucun fichier de code modifié" />
              ) : (
                <Graph
                  elements={graph.elements}
                  layout={view === 'modules' ? 'preset' : 'dagre'}
                  selected={selectionCyId(sel)}
                  onSelect={onGraphSelect}
                  apiRef={api}
                  label={
                    view === 'modules'
                      ? `Graphe de ${plural(visible.size, 'module')} et de leurs dépendances. Le détail est accessible au clavier depuis le panneau latéral.`
                      : `Graphe de ${plural(arch.fileGraph.nodes.length, 'fichier')} : fichiers modifiés et voisins directs.`
                  }
                />
              )}
              <div class="arch-canvas-note small">
                {view === 'modules' && impactOnly && visible.size < displayable.length && <span>{fmt(visible.size)} modules affichés sur {fmt(displayable.length)}</span>}
                {view === 'files' && arch.fileGraph.omitted ? <span>{plural(arch.fileGraph.omitted, 'fichier voisin masqué', 'fichiers voisins masqués')} (plafond d’affichage)</span> : null}
              </div>
            </div>
            {showPanel && (
            <aside class="arch-panel" aria-label="Détail de la sélection" aria-live="polite">
              {panelSel ? (
                <ModulePanel idx={idx} m={panelSel} onSelect={select} />
              ) : panelEdge ? (
                <EdgePanel idx={idx} e={panelEdge} onSelect={select} />
              ) : sel?.kind === 'file' ? (
                <FilePanel idx={idx} path={sel.path} onSelect={select} />
              ) : (
                <TouchedList idx={idx} onSelect={select} />
              )}
            </aside>
            )}
          </div>
          <Legend view={view} cycles={arch.newCycles.length > 0} />
        </Card>
      </div>

      <BlastRadiusCard idx={idx} onSelect={selectAndShow} />

      <Card title="Constats d’architecture" icon="architecture" flush actions={arch.findings.length ? <span class="count">{fmt(arch.findings.length)}</span> : undefined}>
        <Findings findings={arch.findings} empty="Aucune règle enfreinte, aucun cycle introduit" />
      </Card>
    </div>
  );
}
