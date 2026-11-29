import { useMemo, useState } from 'preact/hooks';
import type { CommitInfo, FileChange, FileKind, Finding, GuideItem, KindStats, Report, Risk, Summary } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Callout, Card, Delta, Empty, FileLink, PageHead, SeverityBadge, SeverityIcon } from '../components/ui';
import { fmt, fmtDate, GROUP_LABEL, KIND_LABEL, pct, plural, RISK_LABEL } from '../format';
import { href } from '../router';
import { SpectrumFindingList } from './files/FindingList';
import {
  bodyLines, changedLines, collectFindings, findingsByFile, isSkim, moduleNamer, previewLines, safeUrl, SPECTRUM_META, SPECTRUM_ORDER,
} from './files/model';
import { ModuleTreemap } from './overview/Treemap';
import type { TabProps } from './types';
import './Overview.css';

const refName = (c: CommitInfo) => (c.ref && c.ref !== 'HEAD' ? c.ref : c.shortSha);

function PrHeader({ report }: { report: Report }) {
  const { pr, base, head, commits } = report;
  const [open, setOpen] = useState(false);
  const title = pr?.title ?? head.subject ?? `${refName(base)} → ${refName(head)}`;
  const author = pr?.author ?? head.author;
  const prUrl = safeUrl(pr?.url);
  const body = useMemo(() => bodyLines(pr?.body), [pr?.body]);
  const preview = useMemo(() => previewLines(body, 6, 420), [body]);
  const long = preview.truncated;
  const shown = open || !long ? body : preview.lines;
  return (
    <section class="card ov-pr">
      <h2 class="ov-pr-title">
        {pr?.number ? <span class="ov-pr-num">#{pr.number}</span> : null}
        {title}
      </h2>
      <div class="ov-pr-meta">
        {author && <span>par <strong>{author}</strong></span>}
        <span class="row" style={{ gap: 5 }}>
          <Icon name="branch" size={13} />
          <code>{refName(base)}</code>
          <span aria-label="reçoit">←</span>
          <code>{refName(head)}</code>
        </span>
        <span class="row" style={{ gap: 5 }}>
          <Icon name="commit" size={13} />
          {plural(commits.length, 'commit')}
        </span>
        <span class="row" style={{ gap: 5 }}>
          <Icon name="clock" size={13} />
          {fmtDate(head.date)}
        </span>
        {prUrl && (
          <a class="row" style={{ gap: 5 }} href={prUrl} target="_blank" rel="noreferrer">
            Ouvrir la PR <Icon name="external" size={13} />
          </a>
        )}
      </div>
      {body.length > 0 && (
        <div class="ov-pr-body">
          {shown.map((l, i) =>
            l.heading ? (
              <p key={i} class="ov-pr-h">
                {l.text}
              </p>
            ) : l.item ? (
              <p key={i} class="ov-pr-li">
                {l.text}
              </p>
            ) : l.text ? (
              <p key={i}>{l.text}</p>
            ) : (
              <p key={i} class="ov-pr-gap" aria-hidden="true" />
            ),
          )}
          {long && (
            <button type="button" class="ov-link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? 'Réduire la description' : 'Lire toute la description'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function RiskCard({ risk }: { risk: Risk }) {
  const sum = risk.factors.reduce((n, f) => n + f.points, 0) || 1;
  return (
    <Card title="Risque" icon="zap" class={`ov-risk risk-${risk.level}`}>
      <div class="ov-risk-head">
        <div class={`risk-ring risk-${risk.level}`} style={{ '--p': risk.score }} role="img" aria-label={`Score de risque : ${risk.score} sur 100`}>
          <div>{risk.score}</div>
        </div>
        <div>
          <div class="ov-risk-level">Risque {RISK_LABEL[risk.level].toLowerCase()}</div>
          <div class="muted small">Score sur 100 : somme des facteurs ci-dessous (plafonnée), calculée sans LLM.</div>
        </div>
      </div>
      {risk.factors.length ? (
        <ul class="ov-factors">
          {risk.factors.map((f) => (
            <li key={f.id}>
              <div class="ov-factor-top">
                <span>{f.label}</span>
                <span class="num muted">+{f.points}</span>
              </div>
              <div class="ov-bar" aria-hidden="true">
                <i style={{ width: `${(f.points / sum) * 100}%` }} />
              </div>
              {f.detail && <div class="ov-factor-detail">{f.detail}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <p class="muted small ov-risk-none">Aucun facteur de risque notable : petite PR, hors zones critiques, sans constat bloquant.</p>
      )}
    </Card>
  );
}

function KeyFigures({ summary, files, findings }: { summary: Summary; files: FileChange[]; findings: Finding[] }) {
  const total = summary.additions + summary.deletions;
  const skip = total ? summary.skippableLines / total : 0;
  const toReview = files.filter((f) => !isSkim(f));
  const reviewLines = toReview.reduce((n, f) => n + changedLines(f), 0);
  const critical = findings.filter((f) => f.severity === 'critical').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  return (
    <Card title="Chiffres clés" icon="overview" class="ov-figures">
      <dl class="ov-figs">
        <div>
          <dt>Fichiers</dt>
          <dd>{fmt(summary.files)}</dd>
        </div>
        <div>
          <dt>Lignes</dt>
          <dd>
            <span class="ov-plus">+{fmt(summary.additions)}</span> <span class="ov-minus">−{fmt(summary.deletions)}</span>
          </dd>
        </div>
        <div>
          <dt>Modules touchés</dt>
          <dd>{fmt(summary.modulesTouched)}</dd>
        </div>
        <div>
          <dt>Revue estimée</dt>
          <dd>{summary.reviewMinutes ? `~${fmt(summary.reviewMinutes)} min` : '—'}</dd>
        </div>
        <div>
          <dt>À relire vraiment</dt>
          <dd>
            {fmt(reviewLines)} <small>{reviewLines > 1 ? 'lignes' : 'ligne'}</small>
          </dd>
          <span class="ov-fig-hint">{plural(toReview.length, 'fichier')}</span>
        </div>
        <div>
          <dt>Points d’attention</dt>
          <dd class={critical ? 'ov-crit' : warnings ? 'ov-warn' : ''}>{fmt(critical + warnings)}</dd>
          <span class="ov-fig-hint">
            {critical + warnings ? `${plural(critical, 'critique')} · ${plural(warnings, 'avertissement')}` : 'ni critique ni avertissement'}
          </span>
        </div>
      </dl>
      {summary.skippableLines > 0 ? (
        <a class="ov-skim" href={href('guide')} title="Voir le guide de revue">
          <span class="ov-skim-pct">{pct(skip)}</span>
          <span class="ov-skim-text">
            <strong>du diff peut être survolé</strong>
            <span class="muted small">
              {plural(summary.skippableLines, 'ligne')} dans {plural(summary.skippableFiles, 'fichier')} : lockfiles, fichiers générés, formatage,
              renommages purs.
            </span>
          </span>
          <span class="ov-skim-bar" aria-hidden="true">
            <i style={{ width: `${skip * 100}%` }} />
          </span>
        </a>
      ) : total > 0 ? (
        <p class="ov-skim none muted small">Rien à survoler : chaque ligne du diff mérite une relecture.</p>
      ) : null}
    </Card>
  );
}

function SpectraGlance({ report }: { report: Report }) {
  const spectra = report.summary.spectra;
  const touched = SPECTRUM_ORDER.filter((s) => spectra[s]?.touched).length;
  return (
    <Card title="En un coup d’œil" icon="layers" actions={<span class="muted small">{touched} / {SPECTRUM_ORDER.length} spectres concernés</span>}>
      <div class="grid grid-4 ov-spectra">
        {SPECTRUM_ORDER.map((s) => {
          const st = spectra[s] ?? { touched: false, severity: 'none' as const, count: 0, headline: '' };
          const meta = SPECTRUM_META[s];
          return (
            <a key={s} class={`ov-spec sev-${st.severity} ${st.touched ? '' : 'dim'}`} href={href(s)}>
              <span class="ov-spec-top">
                <span class="ov-spec-icon">
                  <Icon name={meta.icon} />
                </span>
                <span class="ov-spec-label">{meta.label}</span>
                {st.touched && (st.severity === 'none' ? <span class="badge ok">OK</span> : <SeverityBadge severity={st.severity} />)}
              </span>
              <span class="ov-spec-headline">{st.headline || (st.touched ? 'Concerné' : 'Rien à relire ici')}</span>
              <span class="ov-spec-foot">{!st.touched ? 'Non concerné' : st.count ? plural(st.count, 'constat') : 'Aucun constat'}</span>
            </a>
          );
        })}
      </div>
    </Card>
  );
}

const START_LIMIT = 3;

/** Les premiers fichiers du guide de lecture : la réponse directe à « par quoi je commence ? ». */
function StartHere({ guide, fileByPath }: { guide: GuideItem[]; fileByPath: Map<string, FileChange> }) {
  const toRead = guide.filter((g) => g.group !== 'skim').sort((a, b) => a.order - b.order);
  const items = toRead.slice(0, START_LIMIT);
  return (
    <Card
      title="Par où commencer"
      icon="guide"
      flush
      class="ov-start"
      actions={
        toRead.length ? (
          <a class="small row" style={{ gap: 4 }} href={href('guide')}>
            Guide complet ({fmt(toRead.length)}) <Icon name="chevron" size={13} />
          </a>
        ) : undefined
      }
    >
      {items.length ? (
        <ol class="ov-start-list">
          {items.map((g, i) => {
            const file = fileByPath.get(g.path);
            return (
              <li key={g.path}>
                <span class="ov-start-n num" aria-hidden="true">
                  {i + 1}
                </span>
                <span class="ov-start-sev">{g.severity !== 'none' && <SeverityIcon severity={g.severity} size={14} />}</span>
                <span class="ov-start-main">
                  <FileLink path={g.path} />
                  <span class="ov-start-why" title={g.reasons.join(' · ')}>
                    {GROUP_LABEL[g.group]?.title}
                    {g.reasons.length ? ` · ${g.reasons[0]}` : ''}
                  </span>
                </span>
                {file && <Delta additions={file.additions} deletions={file.deletions} />}
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty icon="ok" title="Rien à relire ligne à ligne">
          Tous les fichiers de la PR peuvent être survolés.
        </Empty>
      )}
    </Card>
  );
}

const ATTENTION_LIMIT = 8;

function Attention({ findings }: { findings: Finding[] }) {
  const [all, setAll] = useState(false);
  const important = findings.filter((f) => f.severity === 'critical' || f.severity === 'warning');
  const critical = important.filter((f) => f.severity === 'critical').length;
  const infos = findings.length - important.length;
  const shown = all ? important : important.slice(0, ATTENTION_LIMIT);
  return (
    <Card
      title="Points d’attention"
      icon="warning"
      class="ov-attention"
      flush
      actions={
        important.length ? (
          <span class="row small muted">
            {critical > 0 && (
              <span class="row" style={{ gap: 5 }}>
                <i class="dot critical" />
                {plural(critical, 'critique')}
              </span>
            )}
            {important.length - critical > 0 && (
              <span class="row" style={{ gap: 5 }}>
                <i class="dot warning" />
                {plural(important.length - critical, 'avertissement')}
              </span>
            )}
          </span>
        ) : undefined
      }
    >
      {important.length ? (
        <>
          <SpectrumFindingList findings={shown} />
          {important.length > ATTENTION_LIMIT && (
            <div class="ov-more">
              <button type="button" class="btn" aria-expanded={all} onClick={() => setAll(!all)}>
                <Icon name={all ? 'minus' : 'plus'} size={14} />
                {all ? 'Réduire' : `Voir tout (${fmt(important.length)})`}
              </button>
            </div>
          )}
        </>
      ) : (
        <Empty title="Aucun point d’attention">
          Ni constat critique ni avertissement.{infos ? ` ${plural(infos, 'constat informatif', 'constats informatifs')} dans les onglets des spectres.` : ''}
        </Empty>
      )}
    </Card>
  );
}

function Composition({ summary }: { summary: Summary }) {
  const kinds = (Object.entries(summary.byKind) as [FileKind, KindStats | undefined][])
    .filter((e): e is [FileKind, KindStats] => Boolean(e[1]?.files))
    .map(([kind, k]) => ({ kind, ...k, lines: k.additions + k.deletions }))
    .sort((a, b) => b.lines - a.lines || b.files - a.files || a.kind.localeCompare(b.kind));
  const byLines = kinds.some((k) => k.lines > 0);
  const total = kinds.reduce((n, k) => n + (byLines ? k.lines : k.files), 0) || 1;
  return (
    <Card title="Composition du diff" icon="files" actions={<span class="muted small">par lignes modifiées</span>}>
      {kinds.length ? (
        <>
          <div class="ov-stack" role="img" aria-label="Répartition des lignes modifiées par type de fichier">
            {kinds.map((k) => (
              <i
                key={k.kind}
                class={`ov-k-${k.kind}`}
                style={{ width: `${((byLines ? k.lines : k.files) / total) * 100}%` }}
                title={`${KIND_LABEL[k.kind] ?? k.kind} : ${plural(k.lines, 'ligne')}`}
              />
            ))}
          </div>
          <ul class="ov-kinds">
            {kinds.map((k) => (
              <li key={k.kind}>
                <i class={`ov-sw ov-k-${k.kind}`} />
                <span class="ov-kind-name">{KIND_LABEL[k.kind] ?? k.kind}</span>
                <span class="muted small">{plural(k.files, 'fichier')}</span>
                <Delta additions={k.additions} deletions={k.deletions} />
                <span class="num muted small ov-kind-pct">{pct((byLines ? k.lines : k.files) / total)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <Empty icon="files" title="Aucun fichier modifié" />
      )}
    </Card>
  );
}

function Commits({ report }: { report: Report }) {
  const repoUrl = safeUrl(report.repo.url)?.replace(/\/+$/, '');
  const { map } = report;
  return (
    <Card title="Commits" icon="commit" flush actions={<span class="muted small">{plural(report.commits.length, 'commit')}</span>}>
      {report.commits.length ? (
        <ul class="ov-commits">
          {report.commits.map((c) => (
            <li key={c.sha}>
              {repoUrl ? (
                <a class="ov-sha mono" href={`${repoUrl}/commit/${c.sha}`} target="_blank" rel="noreferrer" title={c.sha}>
                  {c.shortSha}
                </a>
              ) : (
                <code class="ov-sha" title={c.sha}>
                  {c.shortSha}
                </code>
              )}
              <span class="ov-commit-main">
                <span class="ov-commit-subject" title={c.subject}>
                  {c.subject || '(sans message)'}
                </span>
                <span class="muted small">
                  {c.author ? `${c.author} · ` : ''}
                  {fmtDate(c.date)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon="commit" title="Aucun commit entre base et head" />
      )}
      <div class="ov-map">
        {map.source === 'auto' ? (
          <Callout>
            <strong>Cartographie détectée automatiquement</strong> ({plural(map.modules, 'module')}, {plural(map.layers, 'couche')}) : lancez{' '}
            <code>diffboard init</code> pour la versionner et l’enrichir (noms, couches, règles, zones critiques).
          </Callout>
        ) : (
          <span class="muted small row" style={{ gap: 6 }}>
            <Icon name="layers" size={13} />
            Cartographie versionnée (<code>.diffboard/map.yml</code>) : {plural(map.modules, 'module')}, {plural(map.layers, 'couche')}.
          </span>
        )}
      </div>
    </Card>
  );
}

export function OverviewTab({ report }: TabProps) {
  const findings = useMemo(() => collectFindings(report), [report]);
  const byFile = useMemo(() => findingsByFile(findings), [findings]);
  const moduleName = useMemo(() => moduleNamer(report.architecture?.modules), [report]);
  const fileByPath = useMemo(() => new Map(report.files.map((f) => [f.path, f])), [report]);
  return (
    <div class="page ov">
      <PageHead
        title="Vue d’ensemble"
        description="Ce que change la PR, où se concentre le risque et ce qui peut être survolé : de quoi décider par où commencer en moins d’une minute."
        actions={
          <>
            <a class="btn" href={href('files')}>
              <Icon name="files" size={14} />
              Fichiers
            </a>
            <a class="btn ov-cta" href={href('guide')}>
              <Icon name="guide" size={14} />
              Commencer la revue
            </a>
          </>
        }
      />
      <PrHeader report={report} />
      <div class="ov-top">
        <RiskCard risk={report.summary.risk} />
        <div class="ov-side">
          <KeyFigures summary={report.summary} files={report.files} findings={findings} />
          <StartHere guide={report.guide} fileByPath={fileByPath} />
        </div>
      </div>
      <SpectraGlance report={report} />
      <div class="ov-mid">
        <ModuleTreemap files={report.files} byFile={byFile} moduleName={moduleName} />
        <Attention findings={findings} />
      </div>
      <div class="grid grid-2">
        <Composition summary={report.summary} />
        <Commits report={report} />
      </div>
    </div>
  );
}
