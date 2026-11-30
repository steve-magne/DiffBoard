import { useMemo, useState } from 'preact/hooks';
import type { DbColumn, DbTable } from '../../../../src/types/index.js';
import { tr } from '../../../../src/i18n.js';

// Diagramme entité-relation en SVG maison : tables en colonnes par profondeur de clés étrangères
// (tables référencées à gauche, tables qui les référencent à droite), liens courbes colonne → colonne.

const W = 252;
const HEAD = 34;
const ROW = 22;
const MAX_ROWS = 14;
const GAP_X = 96;
const GAP_Y = 26;
const PAD = 20;

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]/g, '').replace(/(ies)$/, 'y').replace(/s$/, '');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

interface Box {
  t: DbTable;
  x: number;
  y: number;
  h: number;
  rows: DbColumn[];
  hidden: number;
}

function layout(tables: DbTable[]): { boxes: Box[]; width: number; height: number } {
  const byKey = new Map(tables.map((t) => [key(t.name), t]));
  for (const t of tables) if (t.model) byKey.set(key(t.model), t);
  const level = new Map<DbTable, number>();
  const depth = (t: DbTable, seen: Set<DbTable>): number => {
    if (level.has(t)) return level.get(t)!;
    if (seen.has(t)) return 0; // cycle
    seen.add(t);
    let d = 0;
    for (const fk of t.foreignKeys) {
      const ref = byKey.get(key(fk.refTable));
      if (ref && ref !== t) d = Math.max(d, depth(ref, seen) + 1);
    }
    level.set(t, d);
    return d;
  };
  for (const t of tables) depth(t, new Set());
  const cols: DbTable[][] = [];
  for (const t of tables) (cols[level.get(t)!] ??= []).push(t);
  const rank = { dropped: 0, added: 1, modified: 2, unchanged: 3 } as const;
  const boxes: Box[] = [];
  let height = 0;
  cols.forEach((list, i) => {
    let y = PAD;
    for (const t of [...list].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name))) {
      // Colonnes modifiées d'abord visibles : on tronque les colonnes inchangées en priorité.
      const changed = t.columns.filter((c) => c.status !== 'unchanged' || c.primaryKey);
      const rest = t.columns.filter((c) => c.status === 'unchanged' && !c.primaryKey);
      const keep = new Set([...changed, ...rest].slice(0, MAX_ROWS));
      const rows = t.columns.filter((c) => keep.has(c));
      const hidden = t.columns.length - rows.length;
      const h = HEAD + Math.max(1, rows.length) * ROW + (hidden ? ROW : 0) + 6;
      boxes.push({ t, x: PAD + i * (W + GAP_X), y, h, rows, hidden });
      y += h + GAP_Y;
    }
    height = Math.max(height, y);
  });
  return { boxes, width: PAD * 2 + cols.length * W + Math.max(0, cols.length - 1) * GAP_X, height: height + PAD - GAP_Y };
}

const STATUS_COLOR: Record<string, string> = {
  added: 'var(--c-added)',
  modified: 'var(--c-modified)',
  dropped: 'var(--c-deleted)',
  removed: 'var(--c-deleted)',
  unchanged: 'var(--border-strong)',
};

function rowY(b: Box, column: string): number {
  const i = b.rows.findIndex((c) => c.name.toLowerCase() === column.toLowerCase() || c.name.replace(/_/g, '').toLowerCase() === column.replace(/_/g, '').toLowerCase());
  return b.y + HEAD + (i < 0 ? 0 : i) * ROW + ROW / 2 + 3;
}

export function Erd({ tables, onSelect }: { tables: DbTable[]; onSelect?: (t: DbTable) => void }) {
  const [hover, setHover] = useState<string | undefined>();
  const [zoom, setZoom] = useState(1);
  const { boxes, width, height } = useMemo(() => layout(tables), [tables]);
  const find = (name: string) => boxes.find((b) => key(b.t.name) === key(name) || (b.t.model && key(b.t.model) === key(name)));

  const links = boxes.flatMap((b) =>
    b.t.foreignKeys.flatMap((fk, i) => {
      const ref = find(fk.refTable);
      if (!ref) return [];
      const y1 = rowY(b, fk.columns[0] ?? '');
      const y2 = rowY(ref, fk.refColumns[0] ?? 'id');
      let d: string;
      if (ref === b) {
        const x = b.x + W;
        d = `M${x},${y1} C${x + 40},${y1} ${x + 40},${y2} ${x},${y2}`;
      } else if (ref.x < b.x) {
        const x1 = b.x;
        const x2 = ref.x + W;
        const mid = (x1 - x2) / 2;
        d = `M${x1},${y1} C${x1 - mid},${y1} ${x2 + mid},${y2} ${x2},${y2}`;
      } else {
        // Même colonne (cycle) : contournement par la droite.
        const x = b.x + W;
        d = `M${x},${y1} C${x + 60},${y1} ${ref.x + W + 60},${y2} ${ref.x + W},${y2}`;
      }
      const active = !hover || hover === b.t.name || hover === ref.t.name;
      return [{ id: `${b.t.name}-${i}`, d, status: fk.status, active, label: `${b.t.name}(${fk.columns.join(', ')}) → ${fk.refTable}(${fk.refColumns.join(', ')})` }];
    }),
  );

  // Table survolée + tables reliées par clé étrangère, dans les deux sens.
  const related = new Set<string>();
  if (hover) {
    related.add(hover);
    for (const b of boxes) {
      for (const fk of b.t.foreignKeys) {
        const ref = find(fk.refTable);
        if (!ref) continue;
        if (b.t.name === hover) related.add(ref.t.name);
        if (ref.t.name === hover) related.add(b.t.name);
      }
    }
  }

  return (
    <div class="erd">
      <div class="erd-tools">
        <button class="btn icon" onClick={() => setZoom((z) => Math.max(0.4, z - 0.15))} aria-label={tr('Dézoomer', 'Zoom out')}>−</button>
        <button class="btn icon" onClick={() => setZoom(1)} aria-label={tr('Taille réelle', 'Actual size')} title="100 %">
          {Math.round(zoom * 100)}
        </button>
        <button class="btn icon" onClick={() => setZoom((z) => Math.min(2, z + 0.15))} aria-label={tr('Zoomer', 'Zoom in')}>+</button>
      </div>
      <div class="erd-scroll">
        <svg width={width * zoom} height={height * zoom} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={tr('Diagramme entité-relation des tables touchées', 'Entity-relationship diagram of the touched tables')}>
          <defs>
            <marker id="erd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
            </marker>
          </defs>
          {links.map((l) => (
            <path
              key={l.id}
              d={l.d}
              fill="none"
              stroke={l.status === 'added' ? 'var(--c-added)' : l.status === 'removed' ? 'var(--c-deleted)' : 'var(--muted)'}
              stroke-width={l.status === 'unchanged' ? 1.4 : 2.2}
              stroke-dasharray={l.status === 'removed' ? '6 4' : undefined}
              opacity={l.active ? (l.status === 'unchanged' ? 0.7 : 1) : 0.12}
              marker-end="url(#erd-arrow)"
            >
              <title>{l.label}</title>
            </path>
          ))}
          {boxes.map((b) => {
            const dim = b.t.status === 'unchanged';
            const faded = hover !== undefined && !related.has(b.t.name);
            return (
              <g
                key={b.t.name}
                class={`erd-table ${dim ? 'dim' : ''}`}
                transform={`translate(${b.x},${b.y})`}
                opacity={faded ? 0.45 : 1}
                onMouseEnter={() => setHover(b.t.name)}
                onMouseLeave={() => setHover(undefined)}
                onClick={() => onSelect?.(b.t)}
              >
                <rect width={W} height={b.h} rx="9" fill="var(--surface)" stroke={STATUS_COLOR[b.t.status]} stroke-width={dim ? 1 : 2} />
                <path d={`M0,9 a9,9 0 0 1 9,-9 h${W - 18} a9,9 0 0 1 9,9 v${HEAD - 9} h-${W} z`} fill={dim ? 'var(--surface-2)' : `color-mix(in srgb, ${STATUS_COLOR[b.t.status]} 14%, var(--surface))`} />
                <text x="12" y="22" class="erd-title" text-decoration={b.t.status === 'dropped' ? 'line-through' : undefined}>
                  {clip(b.t.name, 24)}
                </text>
                {b.t.model && (
                  <text x={W - 12} y="22" text-anchor="end" class="erd-model">
                    {clip(b.t.model, 12)}
                  </text>
                )}
                {b.rows.map((c, i) => {
                  const y = HEAD + i * ROW;
                  const fk = b.t.foreignKeys.some((f) => f.columns.some((x) => x.toLowerCase() === c.name.toLowerCase()));
                  const tint = c.status === 'added' ? 'var(--diff-add-bg)' : c.status === 'removed' ? 'var(--diff-del-bg)' : c.status === 'modified' ? 'color-mix(in srgb, var(--c-modified) 12%, transparent)' : 'none';
                  return (
                    <g key={c.name} transform={`translate(0,${y})`}>
                      <title>{c.status === 'modified' ? `${c.name} : ${c.before} → ${c.after}` : `${c.name} ${c.type ?? ''}${c.nullable === false && !c.primaryKey ? ' NOT NULL' : ''}${c.default ? ` DEFAULT ${c.default}` : ''}`}</title>
                      <rect x="1" y="0" width={W - 2} height={ROW} fill={tint} />
                      {c.status !== 'unchanged' && <rect x="1" y="0" width="3" height={ROW} fill={STATUS_COLOR[c.status]} />}
                      <text x="12" y="15" class="erd-key">
                        {c.primaryKey ? 'PK' : fk ? 'FK' : ''}
                      </text>
                      <text x="36" y="15" class={`erd-col ${c.status}`} text-decoration={c.status === 'removed' ? 'line-through' : undefined}>
                        {clip(c.name, 18)}
                      </text>
                      <text x={W - 12} y="15" text-anchor="end" class="erd-type">
                        {clip(c.type ?? '', 16)}
                      </text>
                    </g>
                  );
                })}
                {!b.rows.length && (
                  <text x="12" y={HEAD + 15} class="erd-type">
                    Colonnes inconnues
                  </text>
                )}
                {b.hidden > 0 && (
                  <text x="12" y={HEAD + b.rows.length * ROW + 15} class="erd-type">
                    + {tr(`${b.hidden} colonne${b.hidden > 1 ? 's' : ''} inchangée${b.hidden > 1 ? 's' : ''}`, `${b.hidden} unchanged column${b.hidden > 1 ? 's' : ''}`)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
