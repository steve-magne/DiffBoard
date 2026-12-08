import type { ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import type { Report } from '../../../src/types/index.js';
import { tr } from '../../../src/i18n.js';
import { checkIntent } from '../intent';
import { fmt, plural } from '../format';
import { Delta, FileLink } from './ui';
import { Icon } from './icons';
import './Intent.css';

/** Gras et `code` en ligne ; le reste en texte (pas d'innerHTML : la description vient de l'auteur de la PR). */
function inline(s: string): ComponentChildren[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') && part.length > 1 ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : part.startsWith('**') && part.endsWith('**') && part.length > 3 ? (
      <strong key={i}>{inline(part.slice(2, -2))}</strong>
    ) : (
      part.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    ),
  );
}

// ponytail: Markdown réduit (titres, listes imbriquées par indentation, paragraphes) ; tableaux et blocs de code
// restent en texte brut. Ajouter un vrai parseur si les descriptions en ont besoin.
export function MiniMarkdown({ text }: { text: string }) {
  const out: ComponentChildren[] = [];
  let list: { depth: number; text: string }[] = [];
  const flush = () => {
    if (!list.length) return;
    const min = Math.min(...list.map((l) => l.depth));
    out.push(
      <ul key={out.length}>
        {list.map((l, i) => (
          <li key={i} style={l.depth > min ? { marginLeft: `${Math.min(3, Math.round((l.depth - min) / 2)) * 16}px` } : undefined}>
            {inline(l.text)}
          </li>
        ))}
      </ul>,
    );
    list = [];
  };
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const item = /^(\s*)[-*+] (.*)$/.exec(raw);
    if (item) {
      list.push({ depth: item[1].length, text: item[2] });
      continue;
    }
    flush();
    const h = /^#{1,6}\s+(.*)$/.exec(raw);
    if (h) out.push(<h4 key={out.length}>{inline(h[1])}</h4>);
    else if (raw.trim() && !/Generated with \[Claude Code\]/.test(raw)) out.push(<p key={out.length}>{inline(raw)}</p>);
  }
  flush();
  return <div class="md">{out}</div>;
}

/**
 * Ce que la PR dit faire, confronté à ce qu'elle fait : la description (souvent rédigée par l'agent), les éléments
 * qu'elle cite retrouvés ou non dans le diff, et le code modifié qu'elle ne mentionne pas.
 */
export function IntentPanel({ report }: { report: Report }) {
  const body = report.pr?.body?.trim();
  const check = useMemo(() => checkIntent(body, report.files), [report]);
  const missing = check.claims.filter((c) => !c.found);
  const found = check.claims.filter((c) => c.found);
  const commits = report.commits.filter((c) => c.subject);
  // Première section (souvent « Quoi ») visible, les suivantes repliées.
  const [first = '', ...rest] = (body ?? '').split(/\n(?=#{1,6}\s)/);
  return (
    <section class="intent" aria-label={tr('Intention de la PR', 'PR intent')}>
      <div class="intent-say">
        <h3>
          <Icon name="guide" size={14} />
          {tr('Ce que la PR dit faire', 'What the PR says it does')}
        </h3>
        {body ? (
          <>
            <MiniMarkdown text={first} />
            {rest.length > 0 && (
              <details class="intent-more">
                <summary>{tr('Suite :', 'More:')} {rest.map((s) => s.match(/^#{1,6}\s+(.*)/)?.[1] ?? '…').join(' · ')}</summary>
                <MiniMarkdown text={rest.join('\n')} />
              </details>
            )}
          </>
        ) : (
          <p class="muted">{tr('Aucune description : rien ne permet de vérifier l’intention. Les commits ci-dessous sont la seule trace.', 'No description: nothing to check the intent against. The commits below are the only trace.')}</p>
        )}
        {commits.length > 1 && (
          <ol class="intent-commits" aria-label="Commits">
            {commits.map((c) => (
              <li key={c.sha}>
                <code>{c.shortSha}</code> {c.subject}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div class="intent-check">
        <h3>
          <Icon name="check" size={14} />
          {tr('Vérifié dans le diff', 'Checked against the diff')}
        </h3>
        {body && (
          <p class={`intent-score ${missing.length ? 'warn' : 'ok'}`}>
            <strong>
              {fmt(found.length)} / {fmt(check.claims.length)}
            </strong>{' '}
            {tr('éléments cités entre `…` retrouvés dans le diff (fichiers ou lignes)', 'items quoted in `…` found in the diff (files or lines)')}
          </p>
        )}
        {missing.length > 0 && (
          <div class="intent-group">
            <span class="intent-label warn">{tr('Cités mais introuvables dans le diff', 'Quoted but not found in the diff')}</span>
            <div class="row wrap">
              {missing.map((c) => (
                <code class="tag warn" key={c.text}>
                  {c.text}
                </code>
              ))}
            </div>
          </div>
        )}
        {check.unmentioned.length > 0 && (
          <div class="intent-group">
            <span class="intent-label">
              {tr('Code modifié que la description ne cite pas', 'Changed code the description does not mention')} · {plural(check.unmentioned.length, 'fichier', 'file')}
            </span>
            <ul class="intent-files">
              {check.unmentioned.map((f) => (
                <li key={f.path}>
                  <FileLink path={f.path} />
                  <Delta additions={f.additions} deletions={f.deletions} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {body && !missing.length && !check.unmentioned.length && <p class="muted small">{tr('La description couvre tout le code modifié.', 'The description covers all the changed code.')}</p>}
      </div>
    </section>
  );
}
