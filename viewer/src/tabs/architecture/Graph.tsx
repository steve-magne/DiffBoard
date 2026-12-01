import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';
import { useEffect, useRef } from 'preact/hooks';

// Enveloppe Cytoscape : création / destruction, styles lus dans les variables CSS du thème
// (ré-appliqués quand <html data-theme> change), survol, sélection, zoom.

let dagreRegistered = false;

export interface GraphApi {
  zoomBy(factor: number): void;
  fit(): void;
  /** Centre la vue sur un élément et fait ressortir son nuage un instant. */
  focus(id: string): void;
}

export interface GraphProps {
  elements: cytoscape.ElementDefinition[];
  layout: 'preset' | 'dagre';
  /** Id Cytoscape de l'élément sélectionné. */
  selected?: string;
  onSelect: (id: string | undefined) => void;
  apiRef: { current: GraphApi | null };
  label: string;
  /** Nuages de révision : id Cytoscape d'un module et numéros Δ des constats qui le visent. */
  clouds?: Cloud[];
}

export interface Cloud {
  id: string;
  tags: number[];
}

const MAX_TAGS = 3;
/** Profondeur des festons, variée de façon déterministe : le trait se lit comme dessiné à la main. */
const LOBES = [0.7, 0.82, 0.76];

/** Contour en festons autour d'un rectangle, parcouru dans le sens horaire : chaque arc bombe vers l'extérieur. */
export function cloudPath(x0: number, y0: number, x1: number, y1: number, bump = 16): string {
  const pts: [number, number][] = [];
  const edge = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / bump));
    for (let i = 1; i <= n; i++) pts.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
  };
  edge(x0, y0, x1, y0);
  edge(x1, y0, x1, y1);
  edge(x1, y1, x0, y1);
  edge(x0, y1, x0, y0);
  const f = (n: number) => n.toFixed(1);
  let d = `M${f(x0)} ${f(y0)}`;
  let prev: [number, number] = [x0, y0];
  for (const [i, p] of pts.entries()) {
    const rr = (Math.hypot(p[0] - prev[0], p[1] - prev[1]) * LOBES[i % LOBES.length]).toFixed(1);
    d += `A${rr} ${rr} 0 0 1 ${f(p[0])} ${f(p[1])}`;
    prev = p;
  }
  return d + 'Z';
}

/** Redessine les nuages sur le calque SVG, en coordonnées écran : ils suivent le zoom et le déplacement du graphe. */
function drawClouds(cy: cytoscape.Core, svg: SVGSVGElement, clouds: Cloud[], emph?: string) {
  // Festons et marge suivent le zoom, bornés pour rester lisibles : des modules voisins ne fusionnent pas.
  const z = cy.zoom();
  const pad = Math.min(12, Math.max(5, 9 * z));
  const bump = Math.min(24, Math.max(14, 20 * z));
  // Éléments SVG construits un à un (pas d'innerHTML) : aucun texte n'est jamais interprété comme du balisage.
  const parts: SVGElement[] = [];
  for (const c of clouds) {
    const n = cy.getElementById(c.id);
    if (n.empty()) continue;
    const b = n.renderedBoundingBox({ includeLabels: false });
    const x0 = b.x1 - pad;
    const y0 = b.y1 - pad;
    const x1 = b.x2 + pad;
    const y1 = b.y2 + pad;
    parts.push(svgEl('path', { class: c.id === emph ? 'cloud on' : 'cloud', d: cloudPath(x0, y0, x1, y1, bump) }));
    // Repères de droite à gauche, espacés selon leur largeur ; au-delà de MAX_TAGS, un repère « +n ».
    const labels = c.tags.length > MAX_TAGS ? [...c.tags.slice(0, MAX_TAGS - 1).map(String), `+${c.tags.length - MAX_TAGS + 1}`] : c.tags.map(String);
    let x = x1 - 4;
    for (const label of labels) {
      const half = 8 + label.length * 2.5;
      const text = svgEl('text', { y: '-2.5' });
      text.textContent = label;
      parts.push(svgEl('g', { class: 'delta-tag', transform: `translate(${(x - half).toFixed(1)} ${(y0 - 4).toFixed(1)})` }, svgEl('path', { d: `M0 -17L${half} 1H-${half}Z` }), text));
      x -= half * 2 + 3;
    }
  }
  svg.replaceChildren(...parts);
}

function svgEl(tag: string, attrs: Record<string, string>, ...children: SVGElement[]): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

type Theme = Record<
  'surface' | 'surface2' | 'surface3' | 'border' | 'borderStrong' | 'text' | 'text2' | 'muted' | 'accent' | 'added' | 'modified' | 'deleted' | 'impacted' | 'renamed' | 'unchanged' | 'critical' | 'warning' | 'font' | 'mono',
  string
>;

const VARS: Record<keyof Theme, string> = {
  surface: '--surface', surface2: '--surface-2', surface3: '--surface-3', border: '--border', borderStrong: '--border-strong',
  text: '--text', text2: '--text-2', muted: '--muted', accent: '--accent', added: '--c-added', modified: '--c-modified',
  deleted: '--c-deleted', impacted: '--c-impacted', renamed: '--c-renamed', unchanged: '--c-unchanged', critical: '--c-critical',
  warning: '--c-warning', font: '--font', mono: '--mono',
};

function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement);
  // Cytoscape refuse une famille entre guillemets et retombe sur Helvetica : on les retire.
  return Object.fromEntries(Object.entries(VARS).map(([k, v]) => [k, cs.getPropertyValue(v).trim().replace(/['"]/g, '') || '#888'])) as Theme;
}

function rgb(c: string): [number, number, number] {
  const s = c.trim();
  if (s.startsWith('#')) {
    const h = s.length === 4 ? [...s.slice(1)].map((x) => x + x).join('') : s.slice(1, 7);
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = s.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const [r, g, b] = m[1].split(/[\s,/]+/).map(Number);
    return [r || 0, g || 0, b || 0];
  }
  return [136, 136, 136];
}

/** Équivalent de `color-mix(in srgb, a w%, b)` (Cytoscape ne comprend pas color-mix). */
function mix(a: string, b: string, w: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return `rgb(${x.map((v, i) => Math.round(v * w + y[i] * (1 - w))).join(',')})`;
}

const rule = (selector: string, style: Record<string, unknown>) => ({ selector, style }) as cytoscape.StylesheetStyle;

function stylesheet(t: Theme): cytoscape.StylesheetJson {
  const tint = (c: string, w = 0.13) => mix(c, t.surface, w);
  return [
    rule('node', { 'font-family': t.font, 'overlay-opacity': 0, 'z-index-compare': 'manual', 'z-index': 3, 'min-zoomed-font-size': 6 }),
    rule('edge', {
      width: 'data(w)', 'curve-style': 'bezier', 'control-point-step-size': 26, 'line-color': t.unchanged, 'line-opacity': 0.5,
      'target-arrow-shape': 'triangle', 'target-arrow-color': t.unchanged, 'arrow-scale': 0.85, 'z-index-compare': 'manual', 'z-index': 1,
      'overlay-opacity': 0, 'font-family': t.font, 'font-size': 10, color: t.text2, 'text-background-color': t.surface,
      'text-background-opacity': 1, 'text-background-padding': '2px', 'text-background-shape': 'rectangle', 'text-rotation': 'autorotate',
    }),
    // Arêtes entre modules d'une même rangée : arc au-dessus des modules intermédiaires (voir arcDistance).
    rule('edge.same-lane', { 'curve-style': 'unbundled-bezier', 'control-point-distances': (e: cytoscape.EdgeSingular) => e.data('cpd') ?? 34, 'control-point-weights': 0.5 }),
    // Arêtes qui sautent des couloirs : points de passage calculés par laneLayout (voir segmentStyle).
    rule('edge.routed', {
      'curve-style': 'round-segments', 'edge-distances': 'node-position', 'segment-radii': 18,
      'segment-weights': (e: cytoscape.EdgeSingular) => e.data('sw'), 'segment-distances': (e: cytoscape.EdgeSingular) => e.data('sd'),
    }),
    rule('edge.added', { 'line-color': t.added, 'target-arrow-color': t.added, 'line-opacity': 1 }),
    rule('edge.removed', { 'line-color': t.deleted, 'target-arrow-color': t.deleted, 'line-style': 'dashed', 'line-dash-pattern': [6, 4], 'line-opacity': 0.9 }),
    rule('edge.cycle', { 'line-color': t.warning, 'target-arrow-color': t.warning, 'line-opacity': 1 }),
    rule('edge.violation', { 'line-color': t.critical, 'target-arrow-color': t.critical, width: 'data(vw)', 'line-opacity': 1, 'z-index': 2 }),
    rule('edge.hl', { 'line-opacity': 1, label: 'data(label)', 'z-index': 2 }),
    rule('edge:selected', { 'underlay-color': t.accent, 'underlay-opacity': 0.28, 'underlay-padding': 5, label: 'data(label)', 'line-opacity': 1 }),

    // ── Vue Modules ──
    rule('node.lane', { shape: 'rectangle', width: 'data(w)', height: 'data(h)', 'background-color': t.surface, 'background-opacity': 0, 'border-width': 0, events: 'no', 'z-index': 0 }),
    rule('node.lane.alt', { 'background-color': t.surface2, 'background-opacity': 0.45 }),
    // Toujours dessiné, même dézoomé : c'est le repère de lecture du graphe.
    rule('node.lane-label', {
      width: 1, height: 1, 'background-opacity': 0, label: 'data(label)', color: t.muted, 'font-size': 11, 'font-weight': 700, 'min-zoomed-font-size': 0,
      'text-transform': 'uppercase', 'text-halign': 'right', 'text-valign': 'center', events: 'no', 'z-index': 1,
    }),
    rule('node.module', {
      shape: 'rectangle', width: 'data(w)', height: 50, 'background-color': t.surface, 'border-width': 1.5,
      'border-color': t.borderStrong, label: 'data(label)', color: t.text, 'font-size': 12.5, 'font-weight': 700, 'text-valign': 'center',
      'text-halign': 'center', 'text-margin-y': -8, 'text-wrap': 'ellipsis', 'text-max-width': 'data(tw)',
    }),
    rule('node.module.st-unchanged', { color: t.text2 }),
    rule('node.module.st-modified', { 'border-color': t.text, 'border-width': 1.5 }),
    rule('node.module.st-added', { 'background-color': tint(t.added), 'border-color': t.added, 'border-width': 2 }),
    rule('node.module.st-deleted', { 'background-color': tint(t.deleted, 0.1), 'border-color': t.deleted, 'border-width': 2, 'border-style': 'dashed', color: t.muted }),
    rule('node.module.st-impacted', { 'background-color': tint(t.impacted, 0.06), 'border-color': t.impacted, 'border-width': 2, 'border-style': 'dashed', 'border-dash-pattern': [5, 3] }),
    rule('node.module:selected', { 'border-color': t.accent, 'border-width': 3, 'underlay-color': t.accent, 'underlay-opacity': 0.18, 'underlay-padding': 5, 'underlay-shape': 'rectangle' }),
    rule('node.sub', {
      width: 1, height: 1, 'background-opacity': 0, label: 'data(label)', color: t.muted, 'font-size': 10.5, 'font-family': t.mono,
      'text-valign': 'center', 'text-halign': 'center', events: 'no', 'z-index': 4,
    }),
    rule('node.crit', {
      shape: 'ellipse', width: 16, height: 16, 'background-color': t.critical, 'border-width': 2, 'border-color': t.surface, label: '!',
      color: '#fff', 'font-size': 10, 'font-weight': 800, 'text-valign': 'center', 'text-halign': 'center', events: 'no', 'z-index': 5,
    }),

    // ── Vue Fichiers ──
    rule('node.group', {
      shape: 'rectangle', 'background-color': t.surface2, 'background-opacity': 0.55, 'border-width': 1,
      'border-color': t.border, label: 'data(label)', color: t.muted, 'font-size': 11, 'font-weight': 700, 'text-valign': 'top',
      'text-halign': 'center', 'text-margin-y': -4, padding: '10px', 'z-index': 0, events: 'no',
    }),
    rule('node.file', {
      shape: 'rectangle', width: 'data(w)', height: 26, 'background-color': t.surface, 'border-width': 1.5,
      'border-color': t.borderStrong, label: 'data(label)', color: t.text2, 'font-family': t.mono, 'font-size': 11, 'text-valign': 'center',
      'text-halign': 'center', 'z-index': 3,
    }),
    rule('node.file.st-context', { color: t.muted, 'border-color': t.border }),
    rule('node.file.st-impacted', { 'border-color': t.impacted, 'border-width': 2, 'border-style': 'dashed', 'border-dash-pattern': [4, 3], color: t.text }),
    rule('node.file.ch-modified', { 'background-color': tint(t.modified), 'border-color': t.modified, 'border-width': 2, color: t.text }),
    rule('node.file.ch-renamed', { 'background-color': tint(t.renamed), 'border-color': t.renamed, 'border-width': 2, color: t.text }),
    rule('node.file.ch-added', { 'background-color': tint(t.added), 'border-color': t.added, 'border-width': 2, color: t.text }),
    rule('node.file.ch-deleted', { 'background-color': tint(t.deleted, 0.1), 'border-color': t.deleted, 'border-width': 2, 'border-style': 'dashed', color: t.muted }),
    rule('node.file.hl', { 'underlay-color': t.accent, 'underlay-opacity': 0.12, 'underlay-padding': 3, 'underlay-shape': 'rectangle' }),

    rule('.faded', { opacity: 0.16 }),
    rule('edge.faded', { opacity: 0.07 }),
  ];
}

const FOCUSABLE = 'node.module, node.file, edge';

/** Atténue tout sauf l'élément `id` et son voisinage immédiat. */
function focus(cy: cytoscape.Core, id: string | undefined) {
  cy.batch(() => {
    cy.elements().removeClass('faded hl');
    if (!id) return;
    const el = cy.getElementById(id);
    if (el.empty()) return;
    // `isNode()` est un garde de type qui rend la branche « arête » inatteignable pour TS : on teste le groupe.
    const keep = el.group() === 'nodes' ? el.closedNeighborhood() : el.union(el.connectedNodes());
    cy.elements(FOCUSABLE).not(keep).addClass('faded');
    keep.addClass('hl');
    const kept = new Set(keep.nodes().map((n) => n.id()));
    cy.nodes('.sub, .crit').forEach((n: cytoscape.NodeSingular) => {
      if (!kept.has(n.data('owner'))) n.addClass('faded');
    });
  });
}

const MAX_INITIAL_ZOOM = 1.15;

export function Graph(props: GraphProps) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const emph = useRef<string | undefined>(undefined);
  const live = useRef(props);
  live.current = props;

  useEffect(() => {
    if (!dagreRegistered) {
      cytoscape.use(dagre);
      dagreRegistered = true;
    }
    const el = container.current!;
    const layout = props.layout === 'dagre'
      ? ({ name: 'dagre', rankDir: 'LR', nodeSep: 18, rankSep: 70, edgeSep: 10, padding: 24 } as cytoscape.LayoutOptions)
      : ({ name: 'preset', padding: 24 } as cytoscape.LayoutOptions);
    const cy = cytoscape({
      container: el,
      elements: props.elements,
      style: stylesheet(readTheme()),
      layout,
      minZoom: 0.08,
      maxZoom: 3,
      // La molette ne zoome qu'après un clic dans le graphe : la page reste défilable.
      userZoomingEnabled: false,
      boxSelectionEnabled: false,
      selectionType: 'single',
      autoungrabify: props.layout === 'preset',
      hideEdgesOnViewport: props.elements.length > 1500,
    });
    cyRef.current = cy;
    const redraw = () => {
      if (overlay.current) drawClouds(cy, overlay.current, live.current.clouds ?? [], emph.current);
    };
    cy.on('viewport resize render', redraw);
    const clampZoom = () => {
      if (cy.zoom() > MAX_INITIAL_ZOOM) {
        cy.zoom(MAX_INITIAL_ZOOM);
        cy.center();
      }
    };
    clampZoom();

    cy.on('tap', FOCUSABLE, (e) => live.current.onSelect(e.target.id()));
    cy.on('tap', (e) => {
      if (e.target === cy) live.current.onSelect(undefined);
    });
    cy.on('mouseover', FOCUSABLE, (e) => {
      el.style.cursor = 'pointer';
      el.title = e.target.data('tip') ?? '';
      focus(cy, e.target.id());
    });
    cy.on('mouseout', FOCUSABLE, () => {
      el.style.cursor = '';
      el.title = '';
      focus(cy, live.current.selected);
    });
    const enableZoom = () => cy.userZoomingEnabled(true);
    const disableZoom = () => cy.userZoomingEnabled(false);
    el.addEventListener('pointerdown', enableZoom);
    el.addEventListener('pointerleave', disableZoom);

    const theme = new MutationObserver(() => cy.style(stylesheet(readTheme())));
    // Le canevas ne demande jamais lui-même la police embarquée : on la charge, puis on redessine.
    document.fonts
      ?.load(`700 12px ${readTheme().font}`)
      .then(() => document.fonts.load(`400 11px ${readTheme().font}`))
      // Même famille, clé de style différente : Cytoscape jette ses textures de libellés dessinées en police de repli.
      .then(() => cyRef.current === cy && cy.style(stylesheet({ ...readTheme(), font: `${readTheme().font}, B612` })))
      .catch(() => undefined);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const resize = new ResizeObserver(() => cy.resize());
    resize.observe(el);

    props.apiRef.current = {
      zoomBy: (f) => cy.zoom({ level: Math.min(3, Math.max(0.08, cy.zoom() * f)), renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } }),
      fit: () => {
        cy.fit(undefined, 24);
        clampZoom();
      },
      focus: (id) => {
        const n = cy.getElementById(id);
        if (n.empty()) return;
        emph.current = id;
        cy.animate({ center: { eles: n } }, { duration: 320, easing: 'ease-out-cubic' });
        setTimeout(() => {
          if (emph.current !== id) return;
          emph.current = undefined;
          redraw();
        }, 1600);
      },
    };
    return () => {
      theme.disconnect();
      resize.disconnect();
      el.removeEventListener('pointerdown', enableZoom);
      el.removeEventListener('pointerleave', disableZoom);
      props.apiRef.current = null;
      cyRef.current = null;
      cy.destroy();
    };
  }, [props.elements, props.layout]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements(':selected').unselect();
      if (props.selected) cy.getElementById(props.selected).select();
    });
    focus(cy, props.selected);
  }, [props.selected, props.elements]);

  useEffect(() => {
    if (cyRef.current && overlay.current) drawClouds(cyRef.current, overlay.current, props.clouds ?? [], emph.current);
  }, [props.clouds, props.elements]);

  return (
    <>
      <div
        ref={container}
        class="arch-canvas"
        role="img"
        aria-label={props.label}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onSelect(undefined);
          else if (e.key === '+' || e.key === '=') props.apiRef.current?.zoomBy(1.25);
          else if (e.key === '-') props.apiRef.current?.zoomBy(0.8);
          else if (e.key === '0') props.apiRef.current?.fit();
        }}
      />
      {props.clouds && <svg ref={overlay} class="arch-clouds" aria-hidden="true" />}
    </>
  );
}
