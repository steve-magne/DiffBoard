import type { ComponentChildren } from 'preact';
import type { ArchEdge, ArchitectureResult, ArchModule, FileChange, Finding } from '../../../../src/types/index.js';
import { Icon } from '../../components/icons';
import { Callout, Delta, FileLink, Findings, StatusBadge } from '../../components/ui';
import { fmt, plural } from '../../format';
import { CHANGED_STATUSES, laneName, laneOf, type Selection } from './elements';
import { tr } from '../../../../src/i18n.js';

// Panneau latéral de l'onglet Architecture : détail du module, de la dépendance ou du fichier
// sélectionné ; à défaut, la liste des modules touchés (alternative au graphe, accessible au clavier).

export interface ArchIndex {
  arch: ArchitectureResult;
  modules: Map<string, ArchModule>;
  files: Map<string, FileChange>;
  findings: Map<string, Finding>;
}

type Select = (sel: Selection) => void;

const CYCLE_PREFIX = 'architecture.cycle:';
const EDGE_STATUS_LABEL: Record<ArchEdge['status'], string> = { added: tr('Nouvelle', 'New'), removed: tr('Supprimée', 'Removed'), unchanged: tr('Existante', 'Existing') };
const EDGE_STATUS_CLASS: Record<ArchEdge['status'], string> = { added: 'added', removed: 'removed', unchanged: 'unchanged' };

export const moduleName = (idx: ArchIndex, id: string) => idx.modules.get(id)?.name ?? id;

/** Violation introduite ou aggravée par la PR (une violation préexistante n'est que du contexte). */
export const isNewViolation = (e: ArchEdge) => !!e.violation && (e.status === 'added' || (e.status === 'unchanged' && !!e.newImports));

function ModuleButton({ idx, id, onSelect }: { idx: ArchIndex; id: string; onSelect: Select }) {
  const m = idx.modules.get(id);
  return (
    <button type="button" class="arch-chip" onClick={() => onSelect({ kind: 'module', id })} title={m ? tr(`Afficher le module ${m.name}`, `Show module ${m.name}`) : id}>
      <span class={`dot ${m?.status ?? ''}`} />
      {moduleName(idx, id)}
    </button>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ComponentChildren }) {
  return (
    <section class="arch-insp-sec">
      <h4>
        {title}
        {count !== undefined && <span class="count">{fmt(count)}</span>}
      </h4>
      {children}
    </section>
  );
}

function Head(props: { kicker: string; title: ComponentChildren; badges?: ComponentChildren; onClose?: () => void }) {
  return (
    <header class="arch-insp-head">
      <div class="arch-insp-kicker">{props.kicker}</div>
      <h3>{props.title}</h3>
      {props.badges && <div class="row wrap arch-insp-badges">{props.badges}</div>}
      {props.onClose && (
        <button type="button" class="btn icon arch-insp-close" onClick={props.onClose} aria-label={tr('Fermer le détail', 'Close details')} title={tr('Fermer (Échap)', 'Close (Esc)')}>
          <Icon name="plus" class="arch-x" />
        </button>
      )}
    </header>
  );
}

/** Tri des dépendances : violations nouvelles, nouvelles, supprimées, puis par poids. */
const RANK: Record<ArchEdge['status'], number> = { added: 0, removed: 1, unchanged: 2 };
function sortEdges(edges: ArchEdge[], other: (e: ArchEdge) => string, idx: ArchIndex): ArchEdge[] {
  return [...edges].sort(
    (a, b) =>
      Number(isNewViolation(b)) - Number(isNewViolation(a)) ||
      RANK[a.status] - RANK[b.status] ||
      b.weight - a.weight ||
      moduleName(idx, other(a)).localeCompare(moduleName(idx, other(b)), 'fr'),
  );
}

function EdgeList({ idx, edges, side, onSelect }: { idx: ArchIndex; edges: ArchEdge[]; side: 'in' | 'out'; onSelect: Select }) {
  const other = (e: ArchEdge) => (side === 'out' ? e.to : e.from);
  if (!edges.length) return <p class="muted small">{side === 'out' ? tr('Ne dépend d’aucun autre module.', 'Depends on no other module.') : tr('Aucun module n’en dépend.', 'No module depends on it.')}</p>;
  return (
    <ul class="arch-deps">
      {sortEdges(edges, other, idx).map((e) => (
        <li key={`${e.from}>${e.to}`}>
          <button type="button" class={`arch-dep ${e.status}`} onClick={() => onSelect({ kind: 'edge', from: e.from, to: e.to })}>
            <span class="arch-dep-arrow" aria-hidden="true">{side === 'out' ? '→' : '←'}</span>
            <span class="arch-dep-name truncate">{moduleName(idx, other(e))}</span>
            {e.violation && e.status !== 'removed' && (
              <span class={`arch-dep-flag ${isNewViolation(e) ? 'new' : ''}`} title={isNewViolation(e) ? tr('Règle enfreinte par la PR', 'Rule broken by the PR') : tr('Règle déjà enfreinte avant la PR', 'Rule already broken before the PR')}>
                <Icon name="critical" size={13} />
              </span>
            )}
            {e.status !== 'unchanged' && <StatusBadge status={EDGE_STATUS_CLASS[e.status]} label={EDGE_STATUS_LABEL[e.status]} />}
            <span class="arch-dep-w muted small num">{fmt(e.weight)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ChangedFiles({ idx, m }: { idx: ArchIndex; m: ArchModule }) {
  return (
    <ul class="arch-files">
      {m.changedFiles.map((p) => {
        const f = idx.files.get(p);
        return (
          <li key={p}>
            <FileLink path={p} />
            <span class="row arch-files-meta">
              {f?.skippable && <span class="tag" title={f.skippable}>{tr('à survoler', 'to skim')}</span>}
              {f && f.status !== 'modified' && <StatusBadge status={f.status} />}
              {f && <Delta additions={f.additions} deletions={f.deletions} />}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const findingsOf = (idx: ArchIndex, ids: string[] | undefined) => (ids ?? []).map((id) => idx.findings.get(id)).filter((f): f is Finding => !!f);

export function ModulePanel({ idx, m, onSelect }: { idx: ArchIndex; m: ArchModule; onSelect: Select }) {
  const layers = new Set(idx.arch.layers.map((l) => l.id));
  const out = idx.arch.edges.filter((e) => e.from === m.id);
  const inc = idx.arch.edges.filter((e) => e.to === m.id);
  const findings = findingsOf(idx, m.findingIds);
  return (
    <div class="arch-insp">
      <Head
        kicker={`Module · ${laneName(idx.arch, laneOf(m, layers))}`}
        title={m.name}
        onClose={() => onSelect(undefined)}
        badges={
          <>
            <StatusBadge status={m.status} />
            {m.critical && <span class="badge critical">{tr('Zone critique', 'Critical area')}</span>}
            {m.unmapped && <span class="badge">{tr('Hors cartographie', 'Outside the map')}</span>}
          </>
        }
      />
      {m.description && <p class="arch-insp-desc">{m.description}</p>}
      <dl class="kv arch-insp-kv">
        <dt>{tr('Fichiers', 'Files')}</dt>
        <dd>
          {plural(m.fileCount, 'fichier', 'file')} {tr('au head', 'at head')}
        </dd>
        {CHANGED_STATUSES.has(m.status) && (
          <>
            <dt>{tr('Changement', 'Change')}</dt>
            <dd class="row">
              <Delta additions={m.additions} deletions={m.deletions} />
              <span class="muted small">
                {plural(m.changedFiles.length, 'fichier', 'file')}
                {m.skippableFiles ? tr(` dont ${fmt(m.skippableFiles)} à survoler`, ` including ${fmt(m.skippableFiles)} to skim`) : ''}
              </span>
            </dd>
          </>
        )}
        <dt>{tr('Responsables', 'Owners')}</dt>
        <dd class="row wrap">{m.owners.length ? m.owners.map((o) => <span class="tag" key={o}>{o}</span>) : <span class="muted">{tr('Non déclarés', 'Not declared')}</span>}</dd>
        <dt>{tr('Chemins', 'Paths')}</dt>
        <dd class="row wrap">{m.paths.map((p) => <code class="tag" key={p}>{p}</code>)}</dd>
        <dt>{tr('Couplage', 'Coupling')}</dt>
        <dd>
          {plural(m.fanIn, 'module dépendant', 'dependent module', 'modules dépendants')} · {plural(m.fanOut, 'dépendance', 'dependency', 'dépendances', 'dependencies')}
        </dd>
      </dl>

      {m.impactedBy.length > 0 && (
        <Section title={tr('Impacté par', 'Impacted by')}>
          <p class="muted small arch-insp-hint">{tr('Ce module importe, directement ou non, du code modifié dans :', 'This module imports, directly or not, changed code in:')}</p>
          <div class="row wrap">{m.impactedBy.map((id) => <ModuleButton key={id} idx={idx} id={id} onSelect={onSelect} />)}</div>
        </Section>
      )}
      {m.changedFiles.length > 0 && (
        <Section title={tr('Fichiers modifiés', 'Changed files')} count={m.changedFiles.length}>
          <ChangedFiles idx={idx} m={m} />
        </Section>
      )}
      <Section title={tr('Dépend de', 'Depends on')} count={out.length}>
        <EdgeList idx={idx} edges={out} side="out" onSelect={onSelect} />
      </Section>
      <Section title={tr('Utilisé par', 'Used by')} count={inc.length}>
        <EdgeList idx={idx} edges={inc} side="in" onSelect={onSelect} />
      </Section>
      {findings.length > 0 && (
        <Section title={tr('Constats', 'Findings')} count={findings.length}>
          <div class="arch-insp-findings">
            <Findings findings={findings} />
          </div>
        </Section>
      )}
    </div>
  );
}

export function EdgePanel({ idx, e, onSelect }: { idx: ArchIndex; e: ArchEdge; onSelect: Select }) {
  const from = idx.modules.get(e.from);
  const to = idx.modules.get(e.to);
  const fresh = e.status === 'removed' ? 0 : (e.newImports ?? 0);
  const findings = idx.arch.findings.filter(
    (f) => f.id === `architecture.rule:${e.from}->${e.to}` || (f.id.startsWith(CYCLE_PREFIX) && [e.from, e.to].every((m) => f.id.slice(CYCLE_PREFIX.length).split(',').includes(m))),
  );
  const layers = new Set(idx.arch.layers.map((l) => l.id));
  return (
    <div class="arch-insp">
      <Head
        kicker={tr('Dépendance entre modules', 'Dependency between modules')}
        title={
          <span class="arch-edge-title">
            <ModuleButton idx={idx} id={e.from} onSelect={onSelect} />
            <span aria-label={tr('dépend de', 'depends on')}>→</span>
            <ModuleButton idx={idx} id={e.to} onSelect={onSelect} />
          </span>
        }
        onClose={() => onSelect(undefined)}
        badges={
          <>
            <StatusBadge status={EDGE_STATUS_CLASS[e.status]} label={EDGE_STATUS_LABEL[e.status]} />
            {e.violation && e.status !== 'removed' && (
              <span class={`badge ${isNewViolation(e) ? 'critical' : 'warning'}`}>{isNewViolation(e) ? tr('Règle enfreinte', 'Rule broken') : tr('Violation préexistante', 'Pre-existing violation')}</span>
            )}
          </>
        }
      />
      {e.violation && e.status !== 'removed' && (
        <Callout kind="warning">
          <strong>{tr('Règle de la cartographie :', 'Map rule:')}</strong> {e.violation}
          {!isNewViolation(e) && <div class="muted small">{tr('Déjà présente avant la PR : elle n’est pas reprochée à ce changement.', 'Already present before the PR: it is not held against this change.')}</div>}
        </Callout>
      )}
      <dl class="kv arch-insp-kv">
        <dt>Imports</dt>
        <dd>
          {plural(e.weight, 'import fichier', 'file import', 'imports fichier')}
          {e.status === 'removed' ? tr(' (avant la PR)', ' (before the PR)') : ''}
        </dd>
        {fresh > 0 && (
          <>
            <dt>{tr('Ajoutés', 'Added')}</dt>
            <dd class="arch-plus">
              +{fmt(fresh)} {tr('par la PR', 'by the PR')}
            </dd>
          </>
        )}
        {e.removedImports ? (
          <>
            <dt>{tr('Retirés', 'Removed')}</dt>
            <dd class="arch-minus">
              −{fmt(e.removedImports)} {tr('par la PR', 'by the PR')}
            </dd>
          </>
        ) : null}
        {from && to && (
          <>
            <dt>{tr('Couches', 'Layers')}</dt>
            <dd>
              {laneName(idx.arch, laneOf(from, layers))} → {laneName(idx.arch, laneOf(to, layers))}
            </dd>
          </>
        )}
      </dl>
      {(e.imports?.length ?? 0) > 0 && (
        <Section title={e.weight > (e.imports?.length ?? 0) ? tr(`Exemples d’imports (${fmt(e.imports!.length)} sur ${fmt(e.weight)})`, `Sample imports (${fmt(e.imports!.length)} of ${fmt(e.weight)})`) : 'Imports'}>
          <ul class="arch-imports">
            {e.imports!.map(([a, b], i) => (
              <li key={`${a}>${b}`} class={i < fresh ? 'new' : e.status === 'removed' ? 'gone' : ''}>
                <FileLink path={a} />
                <span class="arch-imports-to">
                  <span aria-hidden="true">→</span> <FileLink path={b} />
                </span>
                {i < fresh && <span class="badge added">{tr('Nouveau', 'New')}</span>}
                {e.status === 'removed' && <span class="badge removed">{tr('Retiré', 'Removed')}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {findings.length > 0 && (
        <Section title={tr('Constats', 'Findings')} count={findings.length}>
          <div class="arch-insp-findings">
            <Findings findings={findings} />
          </div>
        </Section>
      )}
    </div>
  );
}

const FILE_ROLE: Record<string, string> = {
  impacted: tr('Non modifié, mais importe un fichier modifié : son comportement peut changer.', 'Unchanged, but imports a changed file: its behavior may change.'),
  context: tr('Non modifié : importé par un fichier modifié (contexte).', 'Unchanged: imported by a changed file (context).'),
};

export function FilePanel({ idx, path, onSelect }: { idx: ArchIndex; path: string; onSelect: Select }) {
  const node = idx.arch.fileGraph.nodes.find((n) => n.id === path);
  const uses = idx.arch.fileGraph.edges.filter((e) => e.from === path);
  const usedBy = idx.arch.fileGraph.edges.filter((e) => e.to === path);
  const list = (edges: typeof uses, key: 'from' | 'to') => (
    <ul class="arch-files">
      {edges.map((e) => (
        <li key={e[key]}>
          <FileLink path={e[key]} />
          {e.status !== 'unchanged' && <StatusBadge status={e.status} label={EDGE_STATUS_LABEL[e.status]} />}
        </li>
      ))}
    </ul>
  );
  return (
    <div class="arch-insp">
      <Head kicker={tr('Fichier', 'File')} title={<span class="mono arch-file-title">{path}</span>} onClose={() => onSelect(undefined)} badges={node && <StatusBadge status={node.status === 'changed' ? (node.change ?? 'modified') : node.status === 'impacted' ? 'impacted' : 'unchanged'} label={node.status === 'context' ? tr('Contexte', 'Context') : undefined} />} />
      {node && FILE_ROLE[node.status] && <p class="arch-insp-desc">{FILE_ROLE[node.status]}</p>}
      {node && (
        <dl class="kv arch-insp-kv">
          <dt>Module</dt>
          <dd>
            <ModuleButton idx={idx} id={node.module} onSelect={onSelect} />
          </dd>
        </dl>
      )}
      {uses.length > 0 && <Section title={tr('Importe', 'Imports')} count={uses.length}>{list(uses, 'to')}</Section>}
      {usedBy.length > 0 && <Section title={tr('Importé par', 'Imported by')} count={usedBy.length}>{list(usedBy, 'from')}</Section>}
    </div>
  );
}

/** Contenu par défaut : modules modifiés puis impactés, cliquables. */
export function TouchedList({ idx, onSelect }: { idx: ArchIndex; onSelect: Select }) {
  const mods = idx.arch.modules;
  const changed = mods
    .filter((m) => CHANGED_STATUSES.has(m.status))
    .sort((a, b) => Number(b.critical) - Number(a.critical) || b.additions + b.deletions - (a.additions + a.deletions) || a.name.localeCompare(b.name, 'fr'));
  const impacted = mods.filter((m) => m.status === 'impacted').sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const row = (m: ArchModule) => (
    <li key={m.id}>
      <button type="button" class="arch-mod" onClick={() => onSelect({ kind: 'module', id: m.id })}>
        <span class={`dot ${m.status}`} />
        <span class="arch-mod-name truncate">{m.name}</span>
        {m.critical && (
          <span class="arch-mod-crit" title={tr('Zone critique', 'Critical area')}>
            <Icon name="critical" size={13} />
          </span>
        )}
        {(m.findingIds?.length ?? 0) > 0 && <span class="count warning" title={tr('Constats', 'Findings')}>{fmt(m.findingIds!.length)}</span>}
        <span class="spacer" />
        {CHANGED_STATUSES.has(m.status) ? (
          <Delta additions={m.additions} deletions={m.deletions} />
        ) : (
          <span class="muted small truncate arch-mod-via">via {m.impactedBy.map((id) => moduleName(idx, id)).join(', ')}</span>
        )}
      </button>
    </li>
  );
  return (
    <div class="arch-insp">
      <Head kicker={tr('Sélection', 'Selection')} title={tr('Modules touchés', 'Modules touched')} />
      <p class="muted small arch-insp-hint">{tr('Cliquez un module ou une flèche du graphe (ou un élément ci-dessous) pour afficher son détail.', 'Click a module or an arrow of the graph (or an item below) to show its details.')}</p>
      {changed.length > 0 && (
        <Section title={tr('Modifiés', 'Changed')} count={changed.length}>
          <ul class="arch-mods">{changed.map(row)}</ul>
        </Section>
      )}
      {impacted.length > 0 && (
        <Section title={tr('Impactés par ricochet', 'Impacted indirectly')} count={impacted.length}>
          <ul class="arch-mods">{impacted.map(row)}</ul>
        </Section>
      )}
      {!changed.length && !impacted.length && <p class="muted small">{tr('Aucun module n’est modifié ni impacté par cette PR.', 'No module is changed or impacted by this PR.')}</p>}
    </div>
  );
}
