import type { Finding } from '../../../../src/types/index.js';
import { Icon } from '../../components/icons';
import { FileLink, SeverityIcon } from '../../components/ui';
import { href } from '../../router';
import { SPECTRUM_META } from './model';
import './findings.css';
import { tr } from '../../../../src/i18n.js';

/** Liste de constats multi-spectres : chaque constat indique son spectre d'origine (lien vers l'onglet). */
export function SpectrumFindingList({ findings, showFile = true }: { findings: Finding[]; showFile?: boolean }) {
  return (
    <ul class="findings">
      {findings.map((f) => {
        const meta = SPECTRUM_META[f.spectrum] ?? { label: f.spectrum, icon: 'info' };
        return (
          <li class="finding" key={f.id}>
            <SeverityIcon severity={f.severity} />
            <div>
              <div class="ttl">{f.title}</div>
              {f.detail && <div class="dtl sf-detail">{f.detail}</div>}
              <div class="loc row wrap sf-loc">
                <a class="sf-spectrum" href={href(f.spectrum)} title={tr(`Ouvrir l'onglet ${meta.label}`, `Open the ${meta.label} tab`)}>
                  <Icon name={meta.icon} size={12} />
                  {meta.label}
                </a>
                {f.file && showFile && <FileLink path={f.file} line={f.line} />}
                {f.file && !showFile && f.line ? (
                  <a class="sf-line mono" href={href('files', { f: f.file, l: String(f.line) })}>
                    {tr('ligne', 'line')} {f.line}
                  </a>
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
