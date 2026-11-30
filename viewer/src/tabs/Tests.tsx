import { useMemo } from 'preact/hooks';
import type { DisabledKind, DisabledTest, TestFileChange } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Delta, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Tests.css';
import { tr } from '../../../src/i18n.js';

/** Seuils indicatifs du ratio lignes de test / lignes de source. */
const LOW = 0.2;
const GOOD = 0.5;

const DISABLED_LABEL: Record<DisabledKind, { label: string; cls: string; title: string }> = {
  only: { label: tr('Focalisé', 'Focused'), cls: 'critical', title: tr('Seul ce test s’exécute : le reste de la suite est ignoré', 'Only this test runs: the rest of the suite is skipped') },
  skip: { label: tr('Désactivé', 'Disabled'), cls: 'warning', title: tr('Ce test ne s’exécute plus', 'This test no longer runs') },
  todo: { label: tr('À écrire', 'To write'), cls: 'info', title: tr('Test prévu mais pas encore écrit', 'Planned test not written yet') },
};

function RatioGauge({ ratio, tests, source }: { ratio: number; tests: number; source: number }) {
  const level = !source ? 'none' : ratio >= GOOD ? 'good' : ratio >= LOW ? 'mid' : 'low';
  const verdict = {
    none: tr('Aucune ligne de source ajoutée', 'No source line added'),
    low: tr('Peu de tests au regard du code ajouté', 'Few tests compared to the added code'),
    mid: tr('Tests présents, à compléter', 'Tests present, to be completed'),
    good: tr('Code ajouté bien accompagné de tests', 'Added code well covered by tests'),
  }[level];
  const per100 = Math.round(ratio * 100);
  return (
    <Card title={tr('Ratio tests / source', 'Test / source ratio')} icon="tests" class="tst-gauge">
      <div class="tst-gauge-top">
        <span class={`tst-gauge-v num ${level}`}>{source ? fmt(per100) : '—'}</span>
        <span class="tst-gauge-u">{source ? tr(`ligne${per100 > 1 ? 's' : ''} de test pour 100 lignes de source`, `test line${per100 !== 1 ? 's' : ''} per 100 source lines`) : ''}</span>
      </div>
      <div
        class="tst-bar"
        role="meter"
        aria-label={tr('Ratio lignes de test / lignes de source', 'Test lines / source lines ratio')}
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={Math.min(1, ratio)}
        aria-valuetext={tr(`${per100} lignes de test pour 100 lignes de source`, `${per100} test lines per 100 source lines`)}
      >
        <i class={level} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
        <span class="tst-tick" style={{ left: `${LOW * 100}%` }} />
        <span class="tst-tick" style={{ left: `${GOOD * 100}%` }} />
      </div>
      <div class="tst-scale small muted">
        <span>0</span>
        <span style={{ left: `${LOW * 100}%` }}>{fmt(LOW * 100)}</span>
        <span style={{ left: `${GOOD * 100}%` }}>{fmt(GOOD * 100)}</span>
        <span>100+</span>
      </div>
      <p class={`tst-verdict ${level}`}>{verdict}</p>
      <p class="small muted">
        {tr(
          `+${fmt(tests)} lignes de test · +${fmt(source)} lignes de source (hors fichiers à survoler)`,
          `+${fmt(tests)} test lines · +${fmt(source)} source lines (excluding files to skim)`,
        )}
      </p>
    </Card>
  );
}

function TestCard({ test, changed, disabled }: { test: TestFileChange; changed: Map<string, string>; disabled: DisabledTest[] }) {
  const covers = [...test.covers].sort((a, b) => Number(changed.has(b)) - Number(changed.has(a)) || a.localeCompare(b));
  const noCaseChange = !test.casesAdded.length && !test.casesRemoved.length;
  const kinds = (['only', 'skip', 'todo'] as DisabledKind[]).map((k) => ({ k, n: disabled.filter((d) => (d.kind ?? 'skip') === k).length })).filter((x) => x.n);
  return (
    <li class={`card tst-card ${test.status}`}>
      <div class="tst-card-head">
        <span class="tst-path">
          <FileLink path={test.file} />
        </span>
        <StatusBadge status={test.status} />
        {kinds.map(({ k, n }) => (
          <span key={k} class={`badge ${DISABLED_LABEL[k].cls}`} title={DISABLED_LABEL[k].title}>
            {DISABLED_LABEL[k].label}
            {n > 1 ? ` ×${n}` : ''}
          </span>
        ))}
        <span class="spacer" />
        <Delta additions={test.additions} deletions={test.deletions} />
      </div>
      <div class="tst-card-body">
        {noCaseChange ? (
          <p class="muted small">
            {tr(
              `${test.status === 'renamed' ? 'Fichier renommé, aucun' : 'Aucun'} cas ajouté ni retiré${test.cases !== undefined ? ` · ${plural(test.cases, 'cas', 'case', 'cas')} au total` : ''}.`,
              `${test.status === 'renamed' ? 'File renamed, no' : 'No'} case added or removed${test.cases !== undefined ? ` · ${plural(test.cases, 'cas', 'case', 'cas')} in total` : ''}.`,
            )}
          </p>
        ) : (
          <>
            <ul class="tst-cases" aria-label={tr('Cas de test', 'Test cases')}>
              {test.casesAdded.map((c, i) => (
                <li class="add" key={`a${i}`}>
                  <span class="tst-sign" aria-label={tr('ajouté', 'added')}>
                    +
                  </span>
                  <span>{c}</span>
                </li>
              ))}
              {test.casesRemoved.map((c, i) => (
                <li class="del" key={`r${i}`}>
                  <span class="tst-sign" aria-label={tr('retiré', 'removed')}>
                    −
                  </span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
            {test.cases !== undefined && <p class="muted small">{tr(
                  `${plural(test.cases, 'cas', 'case', 'cas')} dans la version ${test.status === 'deleted' ? 'supprimée' : 'finale'}`,
                  `${plural(test.cases, 'cas', 'case', 'cas')} in the ${test.status === 'deleted' ? 'deleted' : 'final'} version`,
                )}</p>}
          </>
        )}
        {(covers.length > 0 || (test.mocked?.length ?? 0) > 0) && (
          <dl class="tst-covers">
            {covers.length > 0 && (
              <>
                <dt>{tr('Vérifie', 'Checks')}</dt>
                <dd>
                  {covers.map((c) => (
                    <span class={`tst-cover ${changed.has(c) ? 'changed' : ''}`} key={c} title={changed.has(c) ? tr('Modifié par la PR', 'Changed by the PR') : tr('Non modifié par la PR', 'Not changed by the PR')}>
                      <span class={`dot ${changed.has(c) ? changed.get(c) : ''}`} />
                      <FileLink path={c} />
                    </span>
                  ))}
                </dd>
              </>
            )}
            {(test.mocked?.length ?? 0) > 0 && (
              <>
                <dt title={tr('Remplacés par un mock : importés mais pas réellement exécutés', 'Replaced by a mock: imported but not actually executed')}>{tr('Simule', 'Mocks')}</dt>
                <dd>
                  {test.mocked!.map((m) => (
                    <span class="tst-cover mocked" key={m}>
                      <span class="tag">mock</span>
                      <FileLink path={m} />
                    </span>
                  ))}
                </dd>
              </>
            )}
          </dl>
        )}
      </div>
    </li>
  );
}

export function TestsTab({ report }: TabProps) {
  const t = report.tests;
  const changed = useMemo(() => new Map(report.files.map((f) => [f.path, f.status])), [report.files]);
  const sourceAdditions = t.sourceAdditions ?? t.untested.reduce((n, u) => n + u.additions, 0);
  const testAdditions = t.testAdditions ?? t.changedTests.reduce((n, c) => n + c.additions, 0);
  const casesAdded = t.changedTests.reduce((n, c) => n + c.casesAdded.length, 0);
  const casesRemoved = t.changedTests.reduce((n, c) => n + c.casesRemoved.length, 0);
  const untestedLines = t.untested.reduce((n, u) => n + u.additions, 0);
  const maxUntested = Math.max(1, ...t.untested.map((u) => u.additions));

  const head = (
    <PageHead
      title="Tests"
      description={tr(
        `Les tests qui accompagnent la PR : cas ajoutés ou retirés, code modifié sans test, tests désactivés ou focalisés. « Vérifie » signifie importé par le test ou apparié par convention de nommage : ce n’est pas une mesure de couverture.`,
        'The tests that come with the PR: added or removed cases, code changed without tests, disabled or focused tests. “Checks” means imported by the test or matched by naming convention: it is not a coverage measure.',
      )}
    />
  );

  if (!t.changedTests.length && !t.untested.length && !t.disabled.length && !t.findings.length) {
    return (
      <div class="page tst">
        {head}
        <Card>
          <Empty icon="tests" title={tr('Aucun test ni code source testable concerné', 'No test or testable source code involved')}>
            {tr('La PR ne modifie ni fichier de test ni code source applicatif (documentation, configuration, styles…).', 'The PR changes neither test files nor application source code (documentation, configuration, styles…).')}
          </Empty>
        </Card>
      </div>
    );
  }

  return (
    <div class="page tst">
      {head}

      <div class="tst-top">
        <RatioGauge ratio={t.ratio} tests={testAdditions} source={sourceAdditions} />
        <div class="tst-stats">
          <div class="card stat">
            <span class="k">{tr('Fichiers de test modifiés', 'Test files changed')}</span>
            <span class="v num">{fmt(t.changedTests.length)}</span>
            <span class="h">
              <span class="tst-plus">+{fmt(casesAdded)}</span> / <span class="tst-minus">−{fmt(casesRemoved)}</span> {tr('cas', 'cases')}
            </span>
          </div>
          <div class="card stat">
            <span class="k">{tr('Code modifié sans test', 'Code changed without tests')}</span>
            <span class={`v num ${t.untested.length ? 'tst-warn' : ''}`}>{fmt(t.untested.length)}</span>
            <span class="h">{t.untested.length ? tr(`+${fmt(untestedLines)} lignes non accompagnées`, `+${fmt(untestedLines)} uncovered lines`) : tr('tout est accompagné', 'everything is covered')}</span>
          </div>
          <div class="card stat">
            <span class="k">{tr('Tests désactivés ajoutés', 'Disabled tests added')}</span>
            <span class={`v num ${t.disabled.some((d) => d.kind === 'only') ? 'tst-crit' : t.disabled.length ? 'tst-warn' : ''}`}>{fmt(t.disabled.length)}</span>
            <span class="h">{t.disabled.some((d) => d.kind === 'only') ? tr('dont un .only : à retirer', 'including a .only: remove it') : 'skip, only, todo…'}</span>
          </div>
        </div>
      </div>

      {t.findings.length > 0 && (
        <Card title={tr('Points d’attention', 'Points of attention')} icon="warning" flush actions={<Count n={t.findings.length} />}>
          <Findings findings={t.findings} />
        </Card>
      )}

      <section class="tst-section" aria-labelledby="tst-changed">
        <h2 id="tst-changed" class="tst-h2">
          {tr('Tests modifiés', 'Changed tests')} <Count n={t.changedTests.length} />
        </h2>
        {t.changedTests.length ? (
          <ul class="tst-cards">
            {t.changedTests.map((c) => (
              <TestCard key={c.file} test={c} changed={changed} disabled={t.disabled.filter((d) => d.file === c.file)} />
            ))}
          </ul>
        ) : (
          <Card>
            <Empty icon="warning" title={tr('Aucun fichier de test modifié', 'No test file changed')}>
              {tr('Le code modifié par la PR n’est accompagné d’aucun test nouveau ou mis à jour.', 'The code changed by the PR comes with no new or updated test.')}
            </Empty>
          </Card>
        )}
      </section>

      <Card
        title={tr('Code modifié sans test', 'Code changed without tests')}
        icon="files"
        flush
        actions={<span class="muted small">{tr('aucun test modifié ne l’importe ni ne porte son nom', 'no changed test imports it or bears its name')}</span>}
      >
        {t.untested.length ? (
          <div class="scroll">
            <table class="table tst-untested">
              <thead>
                <tr>
                  <th>{tr('Fichier source', 'Source file')}</th>
                  <th class="tst-num">{tr('Lignes ajoutées', 'Added lines')}</th>
                  <th>{tr('Test existant à mettre à jour', 'Existing test to update')}</th>
                </tr>
              </thead>
              <tbody>
                {t.untested.map((u) => (
                  <tr key={u.file} class={u.critical ? 'critical' : ''}>
                    <td>
                      <span class="row wrap tst-file">
                        <FileLink path={u.file} />
                        {u.critical && <span class="badge critical">{tr('Zone critique', 'Critical area')}</span>}
                      </span>
                    </td>
                    <td class="tst-num">
                      <span class="tst-lines">
                        <span class="tst-minibar" aria-hidden="true">
                          <i style={{ width: `${(u.additions / maxUntested) * 100}%` }} />
                        </span>
                        <span class="num tst-plus">+{fmt(u.additions)}</span>
                      </span>
                    </td>
                    <td>{u.testFile ? <FileLink path={u.testFile} /> : <span class="muted small">{tr('Aucun test existant', 'No existing test')}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon="ok" title={tr('Chaque fichier source modifié est accompagné d’un test', 'Every changed source file comes with a test')} />
        )}
      </Card>

      {t.disabled.length > 0 && (
        <Card title={tr('Tests désactivés ou focalisés ajoutés', 'Disabled or focused tests added')} icon="eye" flush actions={<Count n={t.disabled.length} severity={t.disabled.some((d) => d.kind === 'only') ? 'critical' : 'warning'} />}>
          <ul class="tst-disabled">
            {t.disabled.map((d) => {
              const meta = DISABLED_LABEL[d.kind ?? 'skip'];
              return (
                <li key={`${d.file}:${d.line}`}>
                  <span class={`badge ${meta.cls}`} title={meta.title}>
                    {meta.label}
                  </span>
                  <FileLink path={d.file} line={d.line} />
                  <code class="tst-code">{d.text}</code>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <p class="tst-note muted small">
        <Icon name="info" size={14} />
        <span>
          {tr(
            'Un fichier est « accompagné » quand un test enrichi par la PR l’importe directement (hors mocks) ou suit la convention de nommage (foo.test.ts ↔ foo.ts, test_foo.py ↔ foo.py, foo_test.go ↔ foo.go, FooTest.java ↔ Foo.java). Pour une vraie couverture de lignes, publier un rapport lcov en CI.',
            'A file is “covered” when a test enriched by the PR imports it directly (excluding mocks) or follows the naming convention (foo.test.ts ↔ foo.ts, test_foo.py ↔ foo.py, foo_test.go ↔ foo.go, FooTest.java ↔ Foo.java). For real line coverage, publish an lcov report in CI.',
          )}
        </span>
      </p>
    </div>
  );
}
