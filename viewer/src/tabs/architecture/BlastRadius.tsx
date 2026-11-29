import { useState } from 'preact/hooks';
import type { BlastRadius } from '../../../../src/types/index.js';
import { Icon } from '../../components/icons';
import { Card, Empty, FileLink } from '../../components/ui';
import { fmt, plural } from '../../format';
import type { Selection } from './elements';
import { moduleName, PathLink, type ArchIndex } from './Inspector';

// Tableau « Rayon d'impact » : fichiers modifiés les plus importés (dépendants transitifs au head).

const MAX_MODULES = 4;

export function BlastRadiusCard({ idx, onSelect }: { idx: ArchIndex; onSelect: (sel: Selection) => void }) {
  const items = idx.arch.blastRadius;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (file: string) => {
    const next = new Set(open);
    if (next.has(file)) next.delete(file);
    else next.add(file);
    setOpen(next);
  };
  const max = Math.max(1, ...items.map((b) => b.total));

  return (
    <Card title="Rayon d’impact" icon="zap" flush actions={<span class="muted small">Fichiers qui dépendent, directement ou non, de chaque fichier modifié</span>}>
      {!items.length ? (
        <Empty icon="zap" title="Aucune propagation">
          Aucun fichier de code modifié n’est importé par d’autres fichiers : l’impact reste local.
        </Empty>
      ) : (
        <div class="scroll">
          <table class="table arch-blast">
            <thead>
              <tr>
                <th>Fichier modifié</th>
                <th>Dépendants</th>
                <th>Modules touchés</th>
                <th>
                  <span class="arch-sr">Détail</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((b) => (
                <Row key={b.file} b={b} max={max} idx={idx} open={open.has(b.file)} onToggle={() => toggle(b.file)} onSelect={onSelect} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Row(props: { b: BlastRadius; max: number; idx: ArchIndex; open: boolean; onToggle: () => void; onSelect: (sel: Selection) => void }) {
  const { b, idx, open } = props;
  const detailId = `arch-blast-${b.file.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const shown = b.modules.slice(0, MAX_MODULES);
  return (
    <>
      <tr class={open ? 'arch-blast-open' : ''}>
        <td class="arch-blast-file">
          <FileLink path={b.file} />
        </td>
        <td class="arch-blast-n">
          <div class="row">
            <strong class="num">{fmt(b.total)}</strong>
            <span class="arch-blast-bar" aria-hidden="true">
              <i style={{ width: `${Math.max(4, Math.round((b.total / props.max) * 100))}%` }} />
            </span>
          </div>
          {b.direct !== undefined && <span class="muted small">{plural(b.direct, 'direct', 'directs')}</span>}
        </td>
        <td>
          <div class="row wrap arch-blast-mods">
            {shown.map((id) => (
              <button type="button" key={id} class="arch-chip" onClick={() => props.onSelect({ kind: 'module', id })} title="Afficher le module dans le graphe">
                <span class={`dot ${idx.modules.get(id)?.status ?? ''}`} />
                {moduleName(idx, id)}
              </button>
            ))}
            {b.modules.length > shown.length && <span class="muted small">+{fmt(b.modules.length - shown.length)}</span>}
          </div>
        </td>
        <td class="arch-blast-toggle">
          <button
            type="button"
            class="btn icon"
            aria-expanded={open}
            aria-controls={detailId}
            aria-label={open ? 'Masquer les dépendants' : 'Afficher les dépendants'}
            title={open ? 'Masquer les dépendants' : 'Afficher les dépendants'}
            onClick={props.onToggle}
          >
            <Icon name="down" class={open ? 'arch-rot' : ''} />
          </button>
        </td>
      </tr>
      {open && (
        <tr class="arch-blast-detail" id={detailId}>
          <td colSpan={4}>
            <ul class="arch-blast-list">
              {b.dependents.map((d) => (
                <li key={d}>
                  <PathLink idx={idx} path={d} />
                </li>
              ))}
            </ul>
            {b.total > b.dependents.length && <p class="muted small">… et {plural(b.total - b.dependents.length, 'autre fichier', 'autres fichiers')}</p>}
          </td>
        </tr>
      )}
    </>
  );
}
