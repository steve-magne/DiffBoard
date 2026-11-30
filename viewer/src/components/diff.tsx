import { useEffect, useRef } from 'preact/hooks';
import type { FileChange } from '../../../src/types/index.js';
import { Empty } from './ui';
import { tr } from '../../../src/i18n.js';

/** Vue unifiée des hunks d'un fichier. `highlight` : numéros de ligne (head) à marquer. */
export function DiffView({ file, highlight, focusLine }: { file: FileChange; highlight?: number[]; focusLine?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusLine) return;
    // Les lignes des constats sont celles du head : une ligne supprimée de même numéro (data-old) n'est qu'un repli.
    const root = ref.current;
    (root?.querySelector(`[data-new="${focusLine}"]`) ?? root?.querySelector(`[data-old="${focusLine}"]`))?.scrollIntoView({ block: 'center' });
  }, [focusLine, file.path]);

  if (file.binary) return <Empty icon="image" title={tr('Fichier binaire', 'Binary file')} />;
  if (!file.hunks.length) {
    return <Empty icon="files" title={file.status === 'renamed' ? tr('Renommage sans modification', 'Rename without changes') : tr('Aucun contenu à afficher', 'No content to display')} />;
  }
  const marks = new Set(highlight ?? []);
  if (focusLine) marks.add(focusLine);
  return (
    <div class="diff" ref={ref}>
      <table>
        <tbody>
          {file.hunks.map((h, i) => [
            <tr class="hunk" key={`h${i}`}>
              <td class="ln" />
              <td class="ln" />
              <td colSpan={2}>
                @@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@ {h.header}
              </td>
            </tr>,
            ...h.lines.map((l, j) => (
              <tr
                key={`${i}-${j}`}
                class={`${l.type}${l.newLine && marks.has(l.newLine) ? ' mark' : ''}`}
                data-new={l.newLine}
                data-old={l.type === 'del' ? l.oldLine : undefined}
              >
                <td class="ln">{l.oldLine ?? ''}</td>
                <td class="ln">{l.newLine ?? ''}</td>
                <td class="sign">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</td>
                <td>{l.text}</td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
      {file.truncated && <div class="callout info" style={{ margin: 12 }}>{tr('Diff tronqué : fichier trop volumineux pour être affiché en entier.', 'Truncated diff: file too large to be displayed in full.')}</div>}
    </div>
  );
}
