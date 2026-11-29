import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FileChange, Finding } from '../../../../src/types/index.js';
import { Card, Empty } from '../../components/ui';
import { fmt, pct, plural } from '../../format';
import { href, usePersistentState } from '../../router';
import { fitLabel, moduleTiles, squarify, type TileTone } from './layout';

const TONE_LABEL: Record<TileTone, string> = {
  critical: 'Constat critique',
  warning: 'Avertissement',
  added: 'Ajouté',
  modified: 'Modifié',
  deleted: 'Supprimé',
  skim: 'À survoler',
};

type Mode = 'review' | 'all';

/** Carte des changements par module : surface = lignes modifiées, couleur = sévérité ou nature du changement. */
export function ModuleTreemap(props: { files: FileChange[]; byFile: Map<string, Finding[]>; moduleName: (id: string) => string }) {
  const [mode, setMode] = usePersistentState<Mode>('diffboard:overview:treemap', 'review');
  const safeMode: Mode = mode === 'all' ? 'all' : 'review';
  const tiles = useMemo(() => moduleTiles(props.files, props.byFile, props.moduleName, safeMode), [props.files, props.byFile, props.moduleName, safeMode]);
  const hiddenModules = useMemo(
    () => (safeMode === 'review' ? new Set(props.files.map((f) => f.module)).size - tiles.length : 0),
    [props.files, tiles, safeMode],
  );

  // Mise en page en pixels réels (texte net quelle que soit la largeur) : on mesure le conteneur.
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.floor(el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = Math.round(Math.min(380, Math.max(220, width * 0.42)));
  const placed = useMemo(() => squarify(tiles, { x: 0, y: 0, w: width, h: height }), [tiles, width, height]);
  const total = tiles.reduce((n, t) => n + t.lines, 0);
  const tones = [...new Set(tiles.map((t) => t.tone))];

  return (
    <Card
      title="Changements par module"
      icon="architecture"
      class="ov-tm-card"
      actions={
        <div class="seg" role="group" aria-label="Lignes prises en compte">
          <button type="button" aria-pressed={safeMode === 'review'} onClick={() => setMode('review')} title="Exclut lockfiles, fichiers générés, formatage et renommages purs">
            À relire
          </button>
          <button type="button" aria-pressed={safeMode === 'all'} onClick={() => setMode('all')}>
            Tout le diff
          </button>
        </div>
      }
    >
      <div ref={ref} class="ov-tm-wrap">
        {!tiles.length ? (
          <Empty icon="architecture" title={safeMode === 'review' ? 'Aucune ligne à relire' : 'Aucun changement'}>
            {safeMode === 'review' && props.files.length ? 'Tous les fichiers de la PR peuvent être survolés.' : null}
          </Empty>
        ) : width > 0 ? (
          <svg class="ov-tm" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Carte des changements par module">
            {placed.map((p) => {
              const t = p.item;
              const label = p.w >= 44 && p.h >= 22 ? fitLabel(t.label, p.w - 16) : '';
              const sub = label && p.h >= 42 ? fitLabel(`${fmt(t.lines)} lignes · ${plural(t.files, 'fichier')}`, p.w - 16, 6.4) : '';
              const desc = `${t.label} : ${plural(t.lines, 'ligne')} (${pct(total ? t.lines / total : 0)}), ${plural(t.files, 'fichier')}${t.findings ? `, ${plural(t.findings, 'constat')}` : ''} — ${TONE_LABEL[t.tone]}`;
              return (
                <a key={t.id} href={href('files', { m: t.id })} class={`ov-tm-tile ${t.tone}`} aria-label={desc}>
                  <title>{desc}</title>
                  <rect x={p.x + 1} y={p.y + 1} width={Math.max(0, p.w - 2)} height={Math.max(0, p.h - 2)} rx={5} />
                  {label && (
                    <text x={p.x + 9} y={p.y + 19} class="ov-tm-label">
                      {label}
                    </text>
                  )}
                  {sub && (
                    <text x={p.x + 9} y={p.y + 35} class="ov-tm-sub">
                      {sub}
                    </text>
                  )}
                </a>
              );
            })}
          </svg>
        ) : (
          <div style={{ height }} />
        )}
      </div>
      <div class="ov-tm-foot">
        <div class="legend">
          {tones.map((tone) => (
            <span key={tone}>
              <i class={`ov-tm-swatch ${tone}`} />
              {TONE_LABEL[tone]}
            </span>
          ))}
        </div>
        <span class="muted small">
          Surface proportionnelle aux lignes modifiées · cliquez un module pour filtrer ses fichiers
          {hiddenModules > 0 ? ` · ${plural(hiddenModules, 'module masqué', 'modules masqués')} (à survoler uniquement)` : ''}
        </span>
      </div>
    </Card>
  );
}
