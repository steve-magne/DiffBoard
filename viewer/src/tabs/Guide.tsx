import { useEffect, useMemo, useState } from 'preact/hooks';
import type { FileChange, Finding, GuideItem } from '../../../src/types/index.js';
import { DiffView } from '../components/diff';
import { Icon } from '../components/icons';
import { Card, Count, Delta, Empty, FileLink, PageHead, SeverityIcon, StatusBadge } from '../components/ui';
import { fmt, GROUP_LABEL, KIND_LABEL, plural } from '../format';
import { fileInLens, useLens } from '../lens';
import { usePersistentState } from '../router';
import { changedLines, collectFindings, findingsByFile, guideSections, reviewProgress, stepThrough } from './files/model';
import { useShortcuts } from './files/keys';
import { useReviewed } from './files/reviewed';
import type { TabProps } from './types';
import './Guide.css';
import { tr } from '../../../src/i18n.js';

const itemId = (g: GuideItem) => `gd-item-${g.order}`;

function GuideRow(props: {
  item: GuideItem;
  file?: FileChange;
  findings: Finding[];
  done: boolean;
  open: boolean;
  active: boolean;
  onActivate: () => void;
  onToggleDone: () => void;
  onToggleOpen: () => void;
}) {
  const { item, file, done, open, active } = props;
  const lines = props.findings.map((f) => f.line).filter((l): l is number => typeof l === 'number');
  return (
    <li id={itemId(item)} class={`gd-item ${active ? 'active' : ''} ${done ? 'done' : ''}`} onClick={props.onActivate} aria-current={active ? 'true' : undefined}>
      <div class="gd-row">
        <input type="checkbox" class="gd-check" checked={done} onChange={props.onToggleDone} aria-label={tr(`Marquer ${item.path} comme relu`, `Mark ${item.path} as reviewed`)} title={tr('Relu (x)', 'Reviewed (x)')} />
        <span class="gd-order num" aria-hidden="true">
          {item.order + 1}
        </span>
        <span class="gd-sev">{item.severity !== 'none' && <SeverityIcon severity={item.severity} />}</span>
        <div class="gd-main">
          <div class="gd-line">
            <span class="gd-path">
              <FileLink path={item.path} />
            </span>
            {file && <span class="tag">{KIND_LABEL[file.kind] ?? file.kind}</span>}
            {file && <StatusBadge status={file.status} />}
            {item.findings > 0 && <Count n={item.findings} severity={item.severity} />}
            <span class="spacer" />
            {file && <Delta additions={file.additions} deletions={file.deletions} />}
          </div>
          {item.reasons.length > 0 && (
            <div class="gd-reasons">
              {item.reasons.map((r) => (
                <span class="gd-reason" key={r}>
                  {r}
                </span>
              ))}
            </div>
          )}
        </div>
        {file && (
          <button
            type="button"
            class="btn gd-toggle"
            aria-expanded={open}
            title={tr('Afficher le diff (o)', 'Show the diff (o)')}
            onClick={(e) => {
              e.stopPropagation();
              props.onActivate();
              props.onToggleOpen();
            }}
          >
            <Icon name={open ? 'down' : 'chevron'} size={14} />
            {open ? tr('Masquer', 'Hide') : tr('Voir le diff', 'View diff')}
          </button>
        )}
      </div>
      {open && file && (
        <div class="gd-diff">
          <DiffView file={file} highlight={lines} />
        </div>
      )}
    </li>
  );
}

export function GuideTab({ report }: TabProps) {
  const fileByPath = useMemo(() => new Map(report.files.map((f) => [f.path, f])), [report]);
  const byFile = useMemo(() => findingsByFile(collectFindings(report)), [report]);
  const sections = useMemo(() => guideSections(report.guide), [report]);
  const { reviewed, toggle } = useReviewed(report);
  const [hideReviewed, setHideReviewed] = usePersistentState('diffboard:guide:hide-reviewed', false);
  const [skimOpen, setSkimOpen] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string>();

  const progress = reviewProgress(report.guide, fileByPath, reviewed, report.summary.reviewMinutes);
  const lens = useLens();
  const inLens = (g: GuideItem) => fileInLens(lens, fileByPath.get(g.path), byFile.get(g.path) ?? [], fileByPath);
  const isShown = (g: GuideItem) => (g.group !== 'skim' || skimOpen) && !(hideReviewed && reviewed.has(g.path)) && inLens(g);
  const visible = sections.flatMap((s) => s.items.filter(isShown).map((g) => g.path));

  const toggleOpen = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
  };
  const toggleDone = (path: string) => {
    // Le fichier va disparaître de la liste : on passe au suivant pour garder le fil.
    if (hideReviewed && !reviewed.has(path) && path === active) {
      const next = stepThrough(visible, path, 1);
      setActive(next !== path ? next : stepThrough(visible, path, -1));
    }
    toggle(path);
  };

  useShortcuts('guide', (e) => {
    const current = active && visible.includes(active) ? active : undefined;
    if (e.key === 'j' || e.key === 'k') {
      e.preventDefault();
      setActive(stepThrough(visible, current, e.key === 'j' ? 1 : -1));
    } else if (e.key === 'x' && current) {
      e.preventDefault();
      toggleDone(current);
    } else if ((e.key === 'o' || e.key === 'Enter') && current) {
      // Entrée sur un bouton ou un lien garde son comportement natif.
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === 'Enter' && (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT')) return;
      e.preventDefault();
      if (fileByPath.has(current)) toggleOpen(current);
    }
  });
  useEffect(() => {
    const item = active ? report.guide.find((g) => g.path === active) : undefined;
    if (item) document.getElementById(itemId(item))?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const ratio = progress.total ? progress.done / progress.total : 0;

  return (
    <div class="page gd">
      <PageHead
        title={tr('Guide de revue', 'Review guide')}
        description={tr(
          'Ordre de lecture suggéré : contrats et données d’abord, puis le cœur, l’interface et la configuration ; le bruit (lockfiles, générés, formatage) à la fin. Cochez les fichiers au fil de la revue.',
          'Suggested reading order: contracts and data first, then the core, the UI and the configuration; the noise (lockfiles, generated files, formatting) last. Check files off as you review.',
        )}
        actions={
          <button type="button" class="btn" aria-pressed={hideReviewed} onClick={() => setHideReviewed(!hideReviewed)}>
            <Icon name="eye" size={14} />
            {tr('Masquer les fichiers relus', 'Hide reviewed files')}
          </button>
        }
      />

      {report.guide.length === 0 ? (
        <Card>
          <Empty icon="guide" title={tr('Aucun fichier à relire', 'No file to review')}>
            {tr('Cette PR ne modifie aucun fichier.', 'This PR changes no file.')}
          </Empty>
        </Card>
      ) : (
        <>
          <section class="card gd-progress" aria-label={tr('Progression de la revue', 'Review progress')}>
            <div class="gd-progress-top">
              <strong class="num">
                {fmt(progress.done)} / {plural(progress.total, 'fichier relu', 'file reviewed', 'fichiers relus', 'files reviewed')}
              </strong>
              <span class="row muted small" style={{ gap: 5 }}>
                <Icon name="clock" size={13} />
                {progress.total === 0
                  ? tr('Rien à relire ligne à ligne', 'Nothing to review line by line')
                  : progress.remainingMinutes
                    ? tr(`≈ ${fmt(progress.remainingMinutes)} min restantes`, `≈ ${fmt(progress.remainingMinutes)} min left`)
                    : tr('Revue terminée', 'Review complete')}
              </span>
            </div>
            <div
              class="progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              aria-label={tr('Fichiers relus', 'Reviewed files')}
            >
              <i style={{ width: `${ratio * 100}%` }} />
            </div>
            <div class="gd-progress-foot">
              <span class="gd-keys" aria-label={tr('Raccourcis clavier', 'Keyboard shortcuts')}>
                <kbd>j</kbd>
                <kbd>k</kbd> {tr('naviguer', 'navigate')} · <kbd>x</kbd> {tr('relu', 'reviewed')} · <kbd>o</kbd> {tr('ou', 'or')} <kbd>{tr('Entrée', 'Enter')}</kbd> diff
              </span>
              <span class="muted small">{tr('Hors « À survoler » · enregistré dans ce navigateur', 'Excluding “To skim” · saved in this browser')}</span>
            </div>
          </section>

          {progress.total > 0 && progress.done === progress.total && (
            <div class="gd-done" role="status">
              <Icon name="ok" size={18} />
              <span>
                <strong>{tr('Revue terminée.', 'Review complete.')}</strong> {tr('Tous les fichiers à relire sont cochés', 'Every file to review is checked')}
                {report.summary.skippableFiles
                  ? tr(` ; il reste ${plural(report.summary.skippableFiles, 'fichier', 'file')} à survoler.`, `; ${plural(report.summary.skippableFiles, 'fichier', 'file')} left to skim.`)
                  : '.'}
              </span>
            </div>
          )}

          {sections.map(({ group, items: all }) => {
            const items = all.filter(inLens); // compteurs et lignes du groupe restreints à la lentille
            if (!items.length) return null;
            const label = GROUP_LABEL[group];
            const lines = items.reduce((n, g) => n + changedLines(fileByPath.get(g.path)), 0);
            const done = items.filter((g) => reviewed.has(g.path)).length;
            const shown = items.filter(isShown);
            const collapsed = group === 'skim' && !skimOpen;
            return (
              <section class={`card gd-section ${group === 'skim' ? 'skim' : ''}`} key={group} aria-label={label.title}>
                <header class="card-head gd-section-head">
                  <div class="gd-section-title">
                    <h3>
                      {label.title} <Count n={items.length} />
                    </h3>
                    {label.hint && <p class="muted small">{label.hint}</p>}
                  </div>
                  <div class="row small muted gd-section-meta">
                    {group !== 'skim' && (
                      <span class="num">
                        {done}/{items.length} {tr('relus', 'reviewed')}
                      </span>
                    )}
                    <span class="num">{plural(lines, 'ligne', 'line')}</span>
                    {group === 'skim' && (
                      <button type="button" class="btn" aria-expanded={skimOpen} onClick={() => setSkimOpen(!skimOpen)}>
                        <Icon name={skimOpen ? 'down' : 'chevron'} size={14} />
                        {skimOpen ? tr('Replier', 'Collapse') : tr('Afficher', 'Show')}
                      </button>
                    )}
                  </div>
                </header>
                {collapsed ? (
                  <div class="gd-skim-note">
                    <Icon name="zap" size={16} />
                    <span>
                      <strong>{plural(lines, 'ligne économisée', 'line saved', 'lignes économisées', 'lines saved')}</strong>
                      {tr(
                        ` : ${plural(items.length, 'fichier', 'file')} sans enjeu de relecture ligne à ligne. Un coup d’œil suffit ; dépliez pour vérifier.`,
                        `: ${plural(items.length, 'fichier', 'file')} with nothing to review line by line. A glance is enough; expand to check.`,
                      )}
                    </span>
                  </div>
                ) : shown.length ? (
                  <ul class="gd-list">
                    {shown.map((g) => (
                      <GuideRow
                        key={g.path}
                        item={g}
                        file={fileByPath.get(g.path)}
                        findings={byFile.get(g.path) ?? []}
                        done={reviewed.has(g.path)}
                        open={expanded.has(g.path)}
                        active={active === g.path}
                        onActivate={() => setActive(g.path)}
                        onToggleDone={() => toggleDone(g.path)}
                        onToggleOpen={() => toggleOpen(g.path)}
                      />
                    ))}
                  </ul>
                ) : (
                  <p class="gd-all-done muted small">
                    <Icon name="check" size={14} /> {tr('Tous les fichiers de ce groupe sont relus.', 'Every file in this group is reviewed.')}
                  </p>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
