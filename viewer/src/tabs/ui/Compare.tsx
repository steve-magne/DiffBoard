import type { ComponentChildren, JSX, Ref } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Screenshot } from '../../../../src/types/index.js';
import { Icon } from '../../components/icons';
import { StatusBadge } from '../../components/ui';
import { fmtMismatch, regionStyle, zoomFor } from './model';
import { tr } from '../../../../src/i18n.js';

// Comparateur plein écran : côte à côte, curseur, superposition, différences, zones.

export type Mode = 'side' | 'slider' | 'overlay' | 'diff' | 'zones';

export const MODES: { id: Mode; label: string }[] = [
  { id: 'side', label: tr('Côte à côte', 'Side by side') },
  { id: 'slider', label: tr('Curseur', 'Slider') },
  { id: 'overlay', label: tr('Superposition', 'Overlay') },
  { id: 'diff', label: tr('Différences', 'Differences') },
  { id: 'zones', label: tr('Zones', 'Areas') },
];

export const isMode = (m: string | null | undefined): m is Mode => MODES.some((x) => x.id === m);

export const SHOT_LABEL: Record<Screenshot['status'], string> = {
  changed: tr('Différente', 'Different'),
  unchanged: tr('Identique', 'Identical'),
  added: tr('Nouvelle', 'New'),
  removed: tr('Disparue', 'Gone'),
};
export const SHOT_BADGE: Record<Screenshot['status'], string> = { changed: 'modified', unchanged: 'unchanged', added: 'added', removed: 'deleted' };

/** Image de capture : se cale sur la largeur commune et signale proprement un fichier manquant. */
export function ShotImg(props: { src: string; shot: Screenshot; alt: string; class?: string; style?: JSX.CSSProperties }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [props.src]);
  if (broken) {
    return (
      <span class="ui-missing">
        <Icon name="image" size={22} />
        <span>{tr('Image introuvable', 'Image not found')}</span>
        <code>{props.src}</code>
        <span class="small">{tr('Le dossier « shots/ » doit accompagner index.html.', 'The “shots/” folder must sit next to index.html.')}</span>
      </span>
    );
  }
  return (
    <img
      src={props.src}
      alt={props.alt}
      class={props.class}
      style={props.style}
      draggable={false}
      onError={() => setBroken(true)}
      onLoad={(e) => {
        // Les deux captures sont alignées en haut à gauche sur la taille commune (comme pour le calcul du diff).
        // Toujours réaffectée : Preact réutilise le même <img> d'une capture à l'autre (←/→, viewport).
        const img = e.currentTarget;
        const w = props.shot.width;
        img.style.width = w && img.naturalWidth && img.naturalWidth !== w ? `${(img.naturalWidth / w) * 100}%` : '';
      }}
    />
  );
}

/** Cadre aux proportions de la capture : les images et les zones s'y superposent. */
function Frame(props: { shot: Screenshot; width?: number; innerRef?: Ref<HTMLDivElement>; children: ComponentChildren } & Omit<JSX.HTMLAttributes<HTMLDivElement>, 'width'>) {
  const { shot, width, innerRef, children, ...rest } = props;
  const sized = shot.width > 0 && shot.height > 0;
  const style: JSX.CSSProperties = sized
    ? { aspectRatio: `${shot.width} / ${shot.height}`, width: width ? `${width}px` : '100%', maxWidth: width ? 'none' : `${shot.width}px` }
    : {};
  return (
    <div {...rest} ref={innerRef} class={`ui-frame ${sized ? '' : 'flow'} ${(rest.class as string) ?? ''}`} style={style}>
      {children}
    </div>
  );
}

export function Regions(props: { shot: Screenshot; selected?: number; onSelect?: (i: number) => void }) {
  const { shot } = props;
  if (!shot.width || !shot.height) return null;
  return (
    <>
      {shot.regions.map((r, i) =>
        props.onSelect ? (
          <button
            type="button"
            key={i}
            class={`ui-region ${props.selected === i ? 'sel' : ''}`}
            style={regionStyle(r, shot.width, shot.height)}
            aria-label={`Zone ${i + 1}`}
            aria-pressed={props.selected === i}
            onClick={() => props.onSelect!(i)}
          />
        ) : (
          <span key={i} class="ui-region" style={regionStyle(r, shot.width, shot.height)} />
        ),
      )}
    </>
  );
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, [tabindex]:not([tabindex="-1"])';

export function Compare(props: {
  shot: Screenshot;
  /** Captures parcourues avec ←/→ (ordre de la galerie). */
  list: Screenshot[];
  /** Toutes les captures (pour passer d'un viewport à l'autre sur la même page). */
  all: Screenshot[];
  mode: Mode;
  onMode: (m: Mode) => void;
  onOpen: (s: Screenshot) => void;
  onClose: () => void;
}) {
  const { shot, list, all } = props;
  const both = !!(shot.base && shot.head);
  const mode: Mode = both ? props.mode : 'side';
  const idx = list.findIndex((s) => s.id === shot.id);
  const prev = idx > 0 ? list[idx - 1] : undefined;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : undefined;
  const siblings = all.filter((s) => s.route === shot.route).sort((a, b) => a.viewport.localeCompare(b.viewport));

  const [pos, setPos] = useState(50);
  const [opacity, setOpacity] = useState(50);
  const [showZones, setShowZones] = useState(true);
  const [zoneSide, setZoneSide] = useState<'head' | 'base'>('head');
  const [sel, setSel] = useState(-1);
  const [zoom, setZoom] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const dialog = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  // Ouverture : verrouille le défilement de la page, focalise la boîte de dialogue, rend le focus à la fermeture.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => {
      html.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  useEffect(() => {
    setSel(-1);
    setZoom(null);
    stage.current?.scrollTo({ top: 0, left: 0 });
  }, [shot.id]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return; // les flèches règlent le curseur
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' && prev) {
        e.preventDefault();
        props.onOpen(prev);
      } else if (e.key === 'ArrowRight' && next) {
        e.preventDefault();
        props.onOpen(next);
      } else if (both && /^[1-5]$/.test(e.key)) props.onMode(MODES[Number(e.key) - 1].id);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  });

  // Zones : centre la zone choisie après le changement de zoom.
  const fit = shot.width ? Math.min(1, Math.max(0.1, (size.w - 48) / shot.width)) : 1;
  const scale = zoom ?? fit;
  useEffect(() => {
    const el = stage.current;
    const f = frame.current;
    const r = shot.regions[sel];
    if (mode !== 'zones' || !el || !f || !r) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({
      left: f.offsetLeft + (r.x + r.w / 2) * scale - el.clientWidth / 2,
      top: f.offsetTop + (r.y + r.h / 2) * scale - el.clientHeight / 2,
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, [sel, scale, mode, shot.id]);

  const selectZone = (i: number) => {
    const r = shot.regions[i];
    if (!r) return;
    setSel(i);
    setZoom(zoomFor(r, size.w, size.h, fit));
  };

  const trapTab = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const moveSlider = (e: PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width) setPos(clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100));
  };

  const base = shot.base ? <ShotImg src={shot.base} shot={shot} alt={`${tr('Avant :', 'Before:')} ${shot.route} (${shot.viewport})`} /> : null;
  const head = shot.head ? <ShotImg src={shot.head} shot={shot} alt={`${tr('Après :', 'After:')} ${shot.route} (${shot.viewport})`} /> : null;
  const zonesLayer = showZones && <Regions shot={shot} />;

  let body: ComponentChildren;
  if (!both) {
    body = (
      <div class="ui-cmp-single">
        <p class="muted small">
          {shot.status === 'added'
            ? tr('Nouvelle page : aucune capture de la base à comparer.', 'New page: no base screenshot to compare.')
            : tr('Cette page n’a pas pu être capturée sur le head : seule la version de base est disponible.', 'This page could not be captured on the head: only the base version is available.')}
        </p>
        <Frame shot={shot}>{head ?? base}</Frame>
      </div>
    );
  } else if (mode === 'side') {
    body = (
      <div class="ui-cmp-side">
        {(['base', 'head'] as const).map((side) => (
          <figure key={side}>
            <figcaption>
              <span class={`dot ${side === 'base' ? '' : 'modified'}`} />
              {side === 'base' ? tr('Avant', 'Before') : tr('Après', 'After')} <span class="muted">· {side}</span>
            </figcaption>
            <Frame shot={shot}>
              {side === 'base' ? base : head}
              {zonesLayer}
            </Frame>
          </figure>
        ))}
      </div>
    );
  } else if (mode === 'slider') {
    body = (
      <Frame
        shot={shot}
        class="ui-slider"
        onPointerDown={(e) => {
          dragging.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          moveSlider(e);
        }}
        onPointerMove={(e) => dragging.current && moveSlider(e)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        {base}
        {shot.head && <ShotImg src={shot.head} shot={shot} alt={`${tr('Après :', 'After:')} ${shot.route}`} style={{ clipPath: `inset(0 0 0 ${pos}%)` }} />}
        {zonesLayer}
        <div class="ui-handle" style={{ left: `${pos}%` }} aria-hidden="true">
          <span />
        </div>
        <span class="ui-corner l">{tr('Avant', 'Before')}</span>
        <span class="ui-corner r">{tr('Après', 'After')}</span>
      </Frame>
    );
  } else if (mode === 'overlay') {
    body = (
      <Frame shot={shot}>
        {base}
        {shot.head && <ShotImg src={shot.head} shot={shot} alt={`${tr('Après :', 'After:')} ${shot.route}`} style={{ opacity: opacity / 100 }} />}
        {zonesLayer}
        <span class="ui-corner l">{tr(`Avant ${100 - opacity} %`, `Before ${100 - opacity}%`)}</span>
        <span class="ui-corner r">{tr(`Après ${opacity} %`, `After ${opacity}%`)}</span>
      </Frame>
    );
  } else if (mode === 'diff') {
    body = shot.diff ? (
      <Frame shot={shot}>
        <ShotImg src={shot.diff} shot={shot} alt={`${tr('Différences :', 'Differences:')} ${shot.route}`} />
      </Frame>
    ) : (
      <div class="ui-cmp-none">
        <Icon name="ok" size={28} />
        <strong>{tr('Aucun pixel différent', 'No different pixel')}</strong>
        <span class="muted small">{tr('Les deux captures sont identiques au seuil de comparaison près.', 'Both screenshots are identical within the comparison threshold.')}</span>
      </div>
    );
  } else {
    body = (
      <Frame shot={shot} width={shot.width ? Math.round(shot.width * scale) : undefined} class="ui-zoomable" innerRef={frame}>
        {zoneSide === 'head' ? head : base}
        <Regions shot={shot} selected={sel} onSelect={selectZone} />
      </Frame>
    );
  }

  return (
    <div
      class="ui-cmp"
      role="dialog"
      aria-modal="true"
      aria-label={tr(`Comparaison visuelle de ${shot.route} (${shot.viewport})`, `Visual comparison of ${shot.route} (${shot.viewport})`)}
      tabIndex={-1}
      ref={dialog}
      onKeyDown={trapTab}
    >
      <header class="ui-cmp-head">
        <div class="ui-cmp-title">
          <code class="ui-cmp-route" title={shot.route}>
            {shot.route}
          </code>
          <StatusBadge status={SHOT_BADGE[shot.status]} label={SHOT_LABEL[shot.status]} />
          {shot.status === 'changed' && <span class="ui-cmp-pct num">{tr(`${fmtMismatch(shot.mismatch)} des pixels`, `${fmtMismatch(shot.mismatch)} of pixels`)}</span>}
          {siblings.length > 1 && (
            <div class="seg" role="group" aria-label="Viewport">
              {siblings.map((s) => (
                <button type="button" key={s.id} aria-pressed={s.id === shot.id} onClick={() => props.onOpen(s)}>
                  {s.viewport}
                </button>
              ))}
            </div>
          )}
          {siblings.length <= 1 && <span class="tag">{shot.viewport}</span>}
        </div>
        <div class="ui-cmp-actions">
          {both && (
            <div class="seg" role="group" aria-label={tr('Mode de comparaison', 'Comparison mode')}>
              {MODES.map((m, i) => (
                <button type="button" key={m.id} aria-pressed={mode === m.id} onClick={() => props.onMode(m.id)} title={`${m.label} (${tr('touche', 'key')} ${i + 1})`}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
          <div class="row ui-cmp-nav">
            <button type="button" class="btn icon" disabled={!prev} onClick={() => prev && props.onOpen(prev)} aria-label={tr('Capture précédente', 'Previous screenshot')} title={tr('Capture précédente (←)', 'Previous screenshot (←)')}>
              <Icon name="chevron" size={15} class="ui-flip" />
            </button>
            <span class="muted small num">{idx >= 0 ? `${idx + 1} / ${list.length}` : '—'}</span>
            <button type="button" class="btn icon" disabled={!next} onClick={() => next && props.onOpen(next)} aria-label={tr('Capture suivante', 'Next screenshot')} title={tr('Capture suivante (→)', 'Next screenshot (→)')}>
              <Icon name="chevron" size={15} />
            </button>
          </div>
          <button type="button" class="btn icon" onClick={props.onClose} aria-label={tr('Fermer le comparateur', 'Close the comparator')} title={tr('Fermer (Échap)', 'Close (Esc)')}>
            <Icon name="plus" size={17} class="ui-x" />
          </button>
        </div>
      </header>

      <div class="ui-cmp-tools">
        {shot.error && (
          <span class="badge warning" title={shot.error}>
            {tr('Capture en échec :', 'Screenshot failed:')} {shot.error}
          </span>
        )}
        {both && mode === 'slider' && (
          <label class="ui-range">
            <span>{tr('Avant', 'Before')}</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(pos)}
              onInput={(e) => setPos(Number(e.currentTarget.value))}
              aria-label={tr('Position du curseur avant / après', 'Before / after slider position')}
            />
            <span>{tr('Après', 'After')}</span>
          </label>
        )}
        {both && mode === 'overlay' && (
          <label class="ui-range">
            <span>{tr('Opacité de l’après', 'After opacity')}</span>
            <input type="range" min={0} max={100} value={opacity} onInput={(e) => setOpacity(Number(e.currentTarget.value))} aria-label={tr('Opacité de la capture après', 'Opacity of the after screenshot')} />
            <span class="num">{tr(`${opacity} %`, `${opacity}%`)}</span>
          </label>
        )}
        {both && (mode === 'side' || mode === 'slider' || mode === 'overlay') && shot.regions.length > 0 && (
          <button type="button" class="btn" aria-pressed={showZones} onClick={() => setShowZones(!showZones)}>
            <Icon name="eye" size={14} />
            {tr('Zones changées', 'Changed areas')}
          </button>
        )}
        {both && mode === 'diff' && shot.diff && (
          <div class="legend">
            <span>
              <i class="ui-key changed" /> {tr('pixels différents', 'different pixels')}
            </span>
            <span>
              <i class="ui-key yellow" /> {tr('anticrénelage (ignoré)', 'anti-aliasing (ignored)')}
            </span>
            <span>
              <i class="ui-key gray" /> {tr('contenu identique, estompé', 'identical content, faded')}
            </span>
          </div>
        )}
        {both && mode === 'zones' && (
          <>
            <div class="seg" role="group" aria-label={tr('Image affichée', 'Displayed image')}>
              <button type="button" aria-pressed={zoneSide === 'head'} onClick={() => setZoneSide('head')}>
                {tr('Après', 'After')}
              </button>
              <button type="button" aria-pressed={zoneSide === 'base'} onClick={() => setZoneSide('base')}>
                {tr('Avant', 'Before')}
              </button>
            </div>
            <button
              type="button"
              class="btn"
              disabled={zoom === null}
              onClick={() => {
                setSel(-1);
                setZoom(null);
                stage.current?.scrollTo({ top: 0, left: 0 });
              }}
            >
              <Icon name="fit" size={14} />
              {tr('Ajuster à l’écran', 'Fit to screen')}
            </button>
          </>
        )}
        <span class="spacer" />
        <span class="muted small ui-cmp-hint">{tr('← → captures · 1–5 modes · Échap fermer', '← → screenshots · 1–5 modes · Esc close')}</span>
      </div>

      <div class="ui-cmp-body">
        <div class={`ui-cmp-stage ${mode === 'zones' && both ? 'zones' : ''}`} ref={stage}>
          {body}
        </div>
        {both && mode === 'zones' && (
          <aside class="ui-cmp-zones" aria-label={tr('Zones changées', 'Changed areas')}>
            <h3>
              {tr('Zones changées', 'Changed areas')} <span class="count">{shot.regions.length}</span>
            </h3>
            {shot.regions.length ? (
              <ol>
                {shot.regions.map((r, i) => (
                  <li key={i}>
                    <button type="button" class={sel === i ? 'sel' : ''} aria-pressed={sel === i} onClick={() => selectZone(i)}>
                      <span class="ui-zone-n">{i + 1}</span>
                      <span>
                        <span class="num">
                          {r.w} × {r.h} px
                        </span>
                        <span class="muted small num"> {tr('à', 'at')} {r.x}, {r.y}</span>
                      </span>
                      <Icon name="search" size={14} />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p class="muted small">{tr('Aucune zone : les captures sont identiques au seuil de comparaison près.', 'No area: the screenshots are identical within the comparison threshold.')}</p>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
