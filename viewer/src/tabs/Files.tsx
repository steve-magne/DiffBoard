import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ChangeStatus, FileChange, FileKind, Finding, SymbolChange } from '../../../src/types/index.js';
import { DiffView } from '../components/diff';
import { Icon } from '../components/icons';
import { Callout, Card, Count, Delta, DeltaBar, Empty, PageHead, StatusBadge } from '../components/ui';
import { fmt, KIND_LABEL, plural, splitPath, STATUS_LABEL } from '../format';
import { href, navigate, scrollToSection, usePersistentState, type Route } from '../router';
import { SpectrumFindingList } from './files/FindingList';
import { useShortcuts } from './files/keys';
import {
  collectFindings, EMPTY_FILTER, filterFiles, findingsByFile, groupFiles, isSkim, maxSeverity, moduleNamer, STATUS_LETTER, stepThrough,
  type FileFilter,
} from './files/model';
import { useReviewed } from './files/reviewed';
import type { TabProps } from './types';
import './Files.css';
import { tr } from '../../../src/i18n.js';

type GroupBy = 'dir' | 'module';

const SYMBOL_SIGN: Record<SymbolChange['change'], string> = { added: '+', removed: '−', modified: '~' };
const SYMBOL_LABEL: Record<SymbolChange['change'], string> = { added: tr('ajouté', 'added'), removed: tr('retiré', 'removed'), modified: tr('modifié', 'changed') };

/** Paramètres d'URL courants de l'onglet, pour naviguer sans perdre le filtre de module. */
function filesHref(route: Route, patch: Record<string, string | undefined>): string {
  const params: Record<string, string | undefined> = { m: route.params.get('m') ?? undefined, f: route.params.get('f') ?? undefined };
  return href('files', { ...params, ...patch });
}

function FileRow(props: { file: FileChange; findings: Finding[]; selected: boolean; done: boolean; showDir: boolean; link: string; onToggleDone: () => void }) {
  const { file, findings, selected, done } = props;
  const { dir, name } = splitPath(file.path);
  const sev = maxSeverity(findings);
  return (
    <li class={`fl-row ${selected ? 'selected' : ''} ${done ? 'done' : ''} ${isSkim(file) ? 'skim' : ''}`}>
      <a class="fl-row-main" href={props.link} aria-current={selected ? 'page' : undefined} title={file.path}>
        <span class={`fl-st ${file.status}`} title={STATUS_LABEL[file.status]}>
          {STATUS_LETTER[file.status]}
        </span>
        <span class="fl-name">{name}</span>
        {props.showDir && dir && <span class="fl-dir">{dir}</span>}
        <span class="spacer" />
        {findings.length > 0 && <Count n={findings.length} severity={sev} />}
        <DeltaBar additions={file.additions} deletions={file.deletions} />
      </a>
      <button
        type="button"
        class="fl-check"
        aria-pressed={done}
        aria-label={done ? tr(`Marquer ${file.path} comme non relu`, `Mark ${file.path} as not reviewed`) : tr(`Marquer ${file.path} comme relu`, `Mark ${file.path} as reviewed`)}
        title={done ? tr('Relu', 'Reviewed') : tr('Marquer comme relu', 'Mark as reviewed')}
        onClick={props.onToggleDone}
      >
        <Icon name="check" size={13} />
      </button>
    </li>
  );
}

function Symbols({ symbols, path }: { symbols: SymbolChange[]; path: string }) {
  const order = { removed: 0, modified: 1, added: 2 };
  const sorted = [...symbols].sort((a, b) => order[a.change] - order[b.change] || a.name.localeCompare(b.name));
  return (
    <div class="fl-syms">
      <span class="fl-label">{tr('Symboles exportés', 'Exported symbols')}</span>
      {sorted.map((s) => {
        const content = (
          <>
            <b aria-hidden="true">{SYMBOL_SIGN[s.change]}</b>
            {s.name}
            <i>{s.kind}</i>
          </>
        );
        const title = `${s.kind} ${s.name}${tr(' : ', ': ')}${SYMBOL_LABEL[s.change]}`;
        return s.line ? (
          <a key={`${s.change}:${s.name}`} class={`fl-sym ${s.change}`} href={href('files', { f: path, l: String(s.line) })} title={title}>
            {content}
          </a>
        ) : (
          <span key={`${s.change}:${s.name}`} class={`fl-sym ${s.change}`} title={title}>
            {content}
          </span>
        );
      })}
    </div>
  );
}

function FileDetail(props: {
  file: FileChange;
  findings: Finding[];
  moduleName: (id: string) => string;
  focusLine?: number;
  done: boolean;
  nextLink?: string;
  onToggleDone: () => void;
}) {
  const { file, findings, done } = props;
  const lines = findings.map((f) => f.line).filter((l): l is number => typeof l === 'number');
  const actions = (
    <>
      <button type="button" class="btn" aria-pressed={done} onClick={props.onToggleDone}>
        <Icon name="check" size={14} />
        {done ? tr('Relu', 'Reviewed') : tr('Marquer comme relu', 'Mark as reviewed')}
      </button>
      {props.nextLink ? (
        <a class="btn" href={props.nextLink}>
          {tr('Fichier suivant', 'Next file')}
          <Icon name="chevron" size={14} />
        </a>
      ) : (
        <button type="button" class="btn" disabled>
          {tr('Dernier fichier', 'Last file')}
        </button>
      )}
    </>
  );
  return (
    <div class="fl-detail">
      <section class="card fl-head">
        <div class="fl-head-top">
          <h2 class="fl-path" title={file.path}>
            <span class="muted">{splitPath(file.path).dir}</span>
            {splitPath(file.path).name}
          </h2>
          <div class="row fl-head-actions">{actions}</div>
        </div>
        <div class="fl-meta">
          <StatusBadge status={file.status} />
          <span class="tag">{KIND_LABEL[file.kind] ?? file.kind}</span>
          <span>
            <span class="muted">Module </span>
            <a href={href('files', { m: file.module, f: file.path })} title={tr('Filtrer la liste sur ce module', 'Filter the list on this module')}>
              {props.moduleName(file.module)}
            </a>
          </span>
          {file.language && (
            <span>
              <span class="muted">{tr('Langage', 'Language')} </span>
              {file.language}
            </span>
          )}
          <Delta additions={file.additions} deletions={file.deletions} />
          {file.oldPath && (
            <span class="fl-old">
              <span class="muted">{tr('Renommé depuis', 'Renamed from')} </span>
              <code>{file.oldPath}</code>
            </span>
          )}
        </div>
        {file.symbols && file.symbols.length > 0 && <Symbols symbols={file.symbols} path={file.path} />}
      </section>

      {file.skippable && (
        <Callout>
          <strong>{tr('À survoler :', 'To skim:')}</strong> {file.skippable}. {tr('Rien à relire ligne à ligne, un coup d’œil suffit.', 'Nothing to review line by line, a glance is enough.')}
        </Callout>
      )}

      {findings.length > 0 && (
        <Card title={tr('Constats sur ce fichier', 'Findings on this file')} icon="warning" flush actions={<Count n={findings.length} severity={maxSeverity(findings)} />}>
          <SpectrumFindingList findings={findings} showFile={false} />
        </Card>
      )}

      <Card title="Diff" icon="files" flush class="fl-diff-card" actions={<Delta additions={file.additions} deletions={file.deletions} />}>
        <DiffView file={file} highlight={lines} focusLine={props.focusLine} />
      </Card>

      <div class="row fl-foot">
        <span class="spacer" />
        {actions}
      </div>
    </div>
  );
}

export function FilesTab({ report, route }: TabProps) {
  const findings = useMemo(() => collectFindings(report), [report]);
  const byFile = useMemo(() => findingsByFile(findings), [findings]);
  const moduleName = useMemo(() => moduleNamer(report.architecture?.modules), [report]);
  const fileByPath = useMemo(() => new Map(report.files.map((f) => [f.path, f])), [report]);
  const { reviewed, toggle } = useReviewed(report);

  const [filter, setFilter] = useState<Omit<FileFilter, 'module'>>(EMPTY_FILTER);
  const [groupBy, setGroupBy] = usePersistentState<GroupBy>('diffboard:files:group', 'dir');
  const by: GroupBy = groupBy === 'module' ? 'module' : 'dir';
  const moduleParam = route.params.get('m') ?? undefined;
  const lineParam = Number(route.params.get('l')) || undefined;

  const filtered = useMemo(
    () => filterFiles(report.files, { ...filter, module: moduleParam }, byFile),
    [report.files, filter, moduleParam, byFile],
  );
  const groups = useMemo(() => groupFiles(filtered, by, moduleName), [filtered, by, moduleName]);
  const ordered = useMemo(() => groups.flatMap((g) => g.files.map((f) => f.path)), [groups]);

  // Fichier affiché : paramètre f, sinon le premier du guide parmi les fichiers visibles.
  const selectedPath = useMemo(() => {
    const f = route.params.get('f');
    if (f) return f;
    const visible = new Set(ordered);
    return report.guide.find((g) => visible.has(g.path))?.path ?? ordered[0] ?? report.guide[0]?.path ?? report.files[0]?.path;
  }, [route.params, ordered, report]);
  const selected = selectedPath ? fileByPath.get(selectedPath) : undefined;
  const index = selectedPath ? ordered.indexOf(selectedPath) : -1;
  const nextPath = index >= 0 ? ordered[index + 1] : ordered.find((p) => p !== selectedPath);

  // Nouveau fichier : on remonte en haut de la section (sauf au chargement de la page et pour un ancrage sur une
  // ligne, géré par DiffView) et on amène la ligne choisie dans le tiers supérieur du panneau, sans faire défiler la
  // fenêtre (contrairement à scrollIntoView).
  const listRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current && !lineParam) scrollToSection('files');
    mounted.current = true;
    const list = listRef.current;
    const row = list?.querySelector('.fl-row.selected');
    if (!list || !row) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    if (top < list.scrollTop + 32 || top > list.scrollTop + list.clientHeight * 0.6) list.scrollTop = Math.max(0, top - list.clientHeight / 3);
  }, [selectedPath]);

  // j / k : fichier suivant / précédent de la liste filtrée ; x : relu.
  useShortcuts('files', (e) => {
    if (e.key === 'j' || e.key === 'k') {
      const current = selectedPath && ordered.includes(selectedPath) ? selectedPath : undefined;
      const target = stepThrough(ordered, current, e.key === 'j' ? 1 : -1);
      if (!target || target === selectedPath) return;
      e.preventDefault();
      navigate('files', { m: moduleParam, f: target });
    } else if (e.key === 'x' && selected) {
      e.preventDefault();
      toggle(selected.path);
    }
  });

  const kinds = useMemo(() => countBy(report.files, (f) => f.kind), [report.files]);
  const statuses = useMemo(() => countBy(report.files, (f) => f.status), [report.files]);
  const filtering = filter.query !== '' || filter.kind !== '' || filter.status !== '' || filter.hideSkim || filter.withFindings || Boolean(moduleParam);
  const reviewedCount = report.files.filter((f) => reviewed.has(f.path)).length;
  const set = <K extends keyof typeof filter>(key: K, value: (typeof filter)[K]) => setFilter({ ...filter, [key]: value });

  if (!report.files.length) {
    return (
      <div class="page">
        <PageHead title={tr('Fichiers', 'Files')} description={tr('Tous les fichiers modifiés par la PR, avec leur diff et les constats associés.', 'Every file changed by the PR, with its diff and the related findings.')} />
        <Card>
          <Empty icon="files" title={tr('Aucun fichier modifié', 'No file changed')} />
        </Card>
      </div>
    );
  }

  return (
    <div class="page fl">
      <PageHead
        title={tr('Fichiers', 'Files')}
        description={tr(
          'Tous les fichiers modifiés, filtrables par type, statut ou module ; à droite le diff du fichier choisi, annoté des constats de tous les spectres.',
          'Every changed file, filterable by type, status or module; on the right the diff of the chosen file, annotated with the findings of every spectrum.',
        )}
        actions={
          <span class="muted small num">
            {fmt(reviewedCount)} / {plural(report.files.length, 'fichier relu', 'file reviewed', 'fichiers relus', 'files reviewed')}
          </span>
        }
      />
      <div class="fl-layout">
        <aside class="card fl-side" aria-label={tr('Liste des fichiers', 'File list')}>
          <div class="fl-tools">
            <label class="fl-search">
              <Icon name="search" size={14} />
              <input
                type="search"
                class="input"
                placeholder={tr('Rechercher un chemin…', 'Search a path…')}
                value={filter.query}
                onInput={(e) => set('query', (e.currentTarget as HTMLInputElement).value)}
                aria-label={tr('Rechercher un fichier', 'Search a file')}
              />
            </label>
            <div class="fl-selects">
              <select class="input" value={filter.kind} onChange={(e) => set('kind', (e.currentTarget as HTMLSelectElement).value as FileKind | '')} aria-label={tr('Type de fichier', 'File type')}>
                <option value="">{tr('Tous les types', 'All types')}</option>
                {kinds.map(([k, n]) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k] ?? k} ({n})
                  </option>
                ))}
              </select>
              <select class="input" value={filter.status} onChange={(e) => set('status', (e.currentTarget as HTMLSelectElement).value as ChangeStatus | '')} aria-label={tr('Statut', 'Status')}>
                <option value="">{tr('Tous les statuts', 'All statuses')}</option>
                {statuses.map(([s, n]) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s] ?? s} ({n})
                  </option>
                ))}
              </select>
            </div>
            <div class="fl-toggles">
              <button type="button" class="btn" aria-pressed={filter.hideSkim} onClick={() => set('hideSkim', !filter.hideSkim)}>
                {tr('Masquer à survoler', 'Hide to skim')}
              </button>
              <button type="button" class="btn" aria-pressed={filter.withFindings} onClick={() => set('withFindings', !filter.withFindings)}>
                {tr('Avec constats', 'With findings')}
              </button>
              <span class="spacer" />
              <div class="seg" role="group" aria-label={tr('Regrouper par', 'Group by')}>
                <button type="button" aria-pressed={by === 'dir'} onClick={() => setGroupBy('dir')}>
                  {tr('Dossier', 'Folder')}
                </button>
                <button type="button" aria-pressed={by === 'module'} onClick={() => setGroupBy('module')}>
                  Module
                </button>
              </div>
            </div>
            {moduleParam && (
              <div class="fl-chip">
                <Icon name="architecture" size={13} />
                <span class="truncate">
                  Module{tr(' : ', ': ')}<strong>{moduleName(moduleParam)}</strong>
                </span>
                <a class="fl-chip-x" href={filesHref(route, { m: undefined })} aria-label={tr('Retirer le filtre de module', 'Remove the module filter')} title={tr('Retirer le filtre', 'Remove the filter')}>
                  ×
                </a>
              </div>
            )}
            <div class="fl-count small muted">
              <span class="num">
                {filtering ? `${fmt(filtered.length)} / ${plural(report.files.length, 'fichier', 'file')}` : plural(report.files.length, 'fichier', 'file')}
              </span>
              {filtering && (
                <button
                  type="button"
                  class="fl-reset"
                  onClick={() => {
                    setFilter(EMPTY_FILTER);
                    if (moduleParam) navigate('files', { f: route.params.get('f') ?? undefined });
                  }}
                >
                  {tr('Réinitialiser', 'Reset')}
                </button>
              )}
            </div>
          </div>
          <div class="fl-list" ref={listRef}>
            {groups.length ? (
              groups.map((g) => (
                <section class="fl-group" key={g.id}>
                  <h4 class="fl-group-head" title={g.label}>
                    <span class="truncate">{g.label}</span>
                    <span class="num">{g.files.length}</span>
                  </h4>
                  <ul>
                    {g.files.map((f) => (
                      <FileRow
                        key={f.path}
                        file={f}
                        findings={byFile.get(f.path) ?? []}
                        selected={f.path === selectedPath}
                        done={reviewed.has(f.path)}
                        showDir={by === 'module'}
                        link={filesHref(route, { f: f.path, l: undefined })}
                        onToggleDone={() => toggle(f.path)}
                      />
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <Empty icon="search" title={tr('Aucun fichier ne correspond', 'No matching file')}>
                {tr('Modifiez la recherche ou les filtres.', 'Change the search or the filters.')}
              </Empty>
            )}
          </div>
          <div class="fl-keys" aria-label={tr('Raccourcis clavier', 'Keyboard shortcuts')}>
            <kbd>j</kbd>
            <kbd>k</kbd> {tr('fichier suivant / précédent', 'next / previous file')} · <kbd>x</kbd> {tr('relu', 'reviewed')}
          </div>
        </aside>

        <div class="fl-content">
          {selected ? (
            <FileDetail
              key={selected.path}
              file={selected}
              findings={byFile.get(selected.path) ?? []}
              moduleName={moduleName}
              focusLine={lineParam}
              done={reviewed.has(selected.path)}
              nextLink={nextPath ? filesHref(route, { f: nextPath, l: undefined }) : undefined}
              onToggleDone={() => toggle(selected.path)}
            />
          ) : (
            <Card>
              <Empty icon="files" title={tr('Fichier introuvable', 'File not found')}>
                {selectedPath ? (
                  <>
                    <code>{selectedPath}</code> {tr('ne fait pas partie de cette PR.', 'is not part of this PR.')}
                  </>
                ) : (
                  tr('Sélectionnez un fichier dans la liste.', 'Select a file in the list.')
                )}
              </Empty>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function countBy<K extends string>(files: readonly FileChange[], key: (f: FileChange) => K): [K, number][] {
  const map = new Map<K, number>();
  for (const f of files) map.set(key(f), (map.get(key(f)) ?? 0) + 1);
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
