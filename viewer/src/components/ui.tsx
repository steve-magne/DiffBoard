import { createContext, type ComponentChildren } from 'preact';
import { useContext } from 'preact/hooks';
import type { Finding, Severity } from '../../../src/types/index.js';
import { fmt, SEVERITY_LABEL, splitPath, STATUS_LABEL } from '../format';
import { href } from '../router';
import { Icon } from './icons';
import { tr } from '../../../src/i18n.js';

export function Card(props: { title?: ComponentChildren; icon?: string; actions?: ComponentChildren; children?: ComponentChildren; flush?: boolean; class?: string; id?: string }) {
  return (
    <section class={`card ${props.class ?? ''}`} id={props.id}>
      {(props.title || props.actions) && (
        <header class="card-head">
          <h3>
            {props.icon && <Icon name={props.icon} />}
            {props.title}
          </h3>
          {props.actions && <div class="row">{props.actions}</div>}
        </header>
      )}
      <div class={`card-body ${props.flush ? 'flush' : ''}`}>{props.children}</div>
    </section>
  );
}

/** En-tête de section : un titre de niveau 2 par section de la page unique. */
export function PageHead(props: { title: string; description?: ComponentChildren; actions?: ComponentChildren }) {
  return (
    <div class="page-head">
      <div>
        <h2>{props.title}</h2>
        {props.description && <p>{props.description}</p>}
      </div>
      {props.actions && <div class="row wrap">{props.actions}</div>}
    </div>
  );
}

/** Badge de statut : added, modified, deleted, renamed, impacted, removed, dropped, unchanged… */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <span class={`badge ${status}`}>{label ?? STATUS_LABEL[status] ?? status}</span>;
}

export function SeverityBadge({ severity, solid }: { severity: Severity; solid?: boolean }) {
  return <span class={`badge ${severity} ${solid ? 'solid' : ''}`}>{SEVERITY_LABEL[severity]}</span>;
}

export function SeverityIcon({ severity, size = 16 }: { severity: Severity | 'none'; size?: number }) {
  const name = severity === 'none' ? 'ok' : severity;
  const color = { critical: 'var(--c-critical)', warning: 'var(--c-warning)', info: 'var(--c-info)', none: 'var(--c-ok)' }[severity];
  return (
    <span style={{ color, display: 'inline-flex' }}>
      <Icon name={name} size={size} title={severity === 'none' ? 'OK' : SEVERITY_LABEL[severity]} />
    </span>
  );
}

export function Count({ n, severity }: { n: number; severity?: Severity | 'none' }) {
  return <span class={`count ${severity === 'critical' || severity === 'warning' ? severity : ''}`}>{fmt(n)}</span>;
}

export function Delta({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span class="delta">
      <span class="a">+{fmt(additions)}</span>
      <span class="d">−{fmt(deletions)}</span>
    </span>
  );
}

/** Barre de 5 carrés façon GitHub. */
export function DeltaBar({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const a = total ? Math.round((additions / total) * 5) : 0;
  const d = total ? Math.min(5 - a, Math.round((deletions / total) * 5)) : 0;
  return (
    <span class="deltabar" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => <i class={i < a ? 'a' : i < a + d ? 'd' : ''} />)}
    </span>
  );
}

/** Chemins des fichiers de la PR (`report.files`), fournis par App : seuls ceux-là ont un diff dans l'onglet Fichiers. */
export const PrFiles = createContext<ReadonlySet<string> | null>(null);

/**
 * Lien vers un fichier dans l'onglet Fichiers (ancré à une ligne si fournie).
 * Fichier hors de la PR (page impactée, appelant, fichier couvert par un test…) : simple libellé, sans lien vers « Fichier introuvable ».
 */
export function FileLink({ path, line, short }: { path: string; line?: number; short?: boolean }) {
  const { dir, name } = splitPath(path);
  const files = useContext(PrFiles);
  const content = (
    <>
      {!short && <span class="dir">{dir}</span>}
      {name}
      {line ? <span class="dir">:{line}</span> : null}
    </>
  );
  if (files && !files.has(path)) {
    return (
      <span class="filelink plain" title={`${path} ${tr('(non modifié par la PR)', '(not changed by the PR)')}`}>
        {content}
      </span>
    );
  }
  return (
    <a class="filelink" href={href('files', { f: path, l: line ? String(line) : undefined })} title={path}>
      {content}
    </a>
  );
}

export function Empty({ icon = 'ok', title, children }: { icon?: string; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <Icon name={icon} size={28} />
      <strong>{title}</strong>
      {children && <div class="small">{children}</div>}
    </div>
  );
}

export function Callout({ kind = 'info', children }: { kind?: 'info' | 'warning'; children: ComponentChildren }) {
  return (
    <div class={`callout ${kind}`}>
      <SeverityIcon severity={kind} />
      <div>{children}</div>
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ComponentChildren; hint?: ComponentChildren }) {
  return (
    <div class="card stat">
      <span class="k">{label}</span>
      <span class="v">{value}</span>
      {hint && <span class="h">{hint}</span>}
    </div>
  );
}

export function Findings({ findings, empty = tr('Aucun point d’attention', 'No points of attention') }: { findings: Finding[]; empty?: string }) {
  if (!findings.length) return <Empty title={empty} />;
  return (
    <ul class="findings">
      {findings.map((f) => (
        <li class="finding" key={f.id}>
          <SeverityIcon severity={f.severity} />
          <div>
            <div class="ttl">{f.title}</div>
            {f.detail && <div class="dtl">{f.detail}</div>}
            {f.file && (
              <div class="loc">
                <FileLink path={f.file} line={f.line} />
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
