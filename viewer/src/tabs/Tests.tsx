import { useMemo } from 'preact/hooks';
import type { DisabledKind, DisabledTest, TestFileChange } from '../../../src/types/index.js';
import { Icon } from '../components/icons';
import { Card, Count, Delta, Empty, FileLink, Findings, PageHead, StatusBadge } from '../components/ui';
import { fmt, plural } from '../format';
import type { TabProps } from './types';
import './Tests.css';

/** Seuils indicatifs du ratio lignes de test / lignes de source. */
const LOW = 0.2;
const GOOD = 0.5;

const DISABLED_LABEL: Record<DisabledKind, { label: string; cls: string; title: string }> = {
  only: { label: 'Focalisé', cls: 'critical', title: 'Seul ce test s’exécute : le reste de la suite est ignoré' },
  skip: { label: 'Désactivé', cls: 'warning', title: 'Ce test ne s’exécute plus' },
  todo: { label: 'À écrire', cls: 'info', title: 'Test prévu mais pas encore écrit' },
};

function RatioGauge({ ratio, tests, source }: { ratio: number; tests: number; source: number }) {
  const level = !source ? 'none' : ratio >= GOOD ? 'good' : ratio >= LOW ? 'mid' : 'low';
  const verdict = {
    none: 'Aucune ligne de source ajoutée',
    low: 'Peu de tests au regard du code ajouté',
    mid: 'Tests présents, à compléter',
    good: 'Code ajouté bien accompagné de tests',
  }[level];
  const per100 = Math.round(ratio * 100);
  return (
    <Card title="Ratio tests / source" icon="tests" class="tst-gauge">
      <div class="tst-gauge-top">
        <span class={`tst-gauge-v num ${level}`}>{source ? fmt(per100) : '—'}</span>
        <span class="tst-gauge-u">{source ? `ligne${per100 > 1 ? 's' : ''} de test pour 100 lignes de source` : ''}</span>
      </div>
      <div
        class="tst-bar"
        role="meter"
        aria-label="Ratio lignes de test / lignes de source"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={Math.min(1, ratio)}
        aria-valuetext={`${per100} lignes de test pour 100 lignes de source`}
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
        +{fmt(tests)} lignes de test · +{fmt(source)} lignes de source (hors fichiers à survoler)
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
            {test.status === 'renamed' ? 'Fichier renommé, aucun' : 'Aucun'} cas ajouté ni retiré{test.cases !== undefined ? ` · ${plural(test.cases, 'cas', 'cas')} au total` : ''}.
          </p>
        ) : (
          <>
            <ul class="tst-cases" aria-label="Cas de test">
              {test.casesAdded.map((c, i) => (
                <li class="add" key={`a${i}`}>
                  <span class="tst-sign" aria-label="ajouté">
                    +
                  </span>
                  <span>{c}</span>
                </li>
              ))}
              {test.casesRemoved.map((c, i) => (
                <li class="del" key={`r${i}`}>
                  <span class="tst-sign" aria-label="retiré">
                    −
                  </span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
            {test.cases !== undefined && <p class="muted small">{plural(test.cases, 'cas', 'cas')} dans la version {test.status === 'deleted' ? 'supprimée' : 'finale'}</p>}
          </>
        )}
        {(covers.length > 0 || (test.mocked?.length ?? 0) > 0) && (
          <dl class="tst-covers">
            {covers.length > 0 && (
              <>
                <dt>Vérifie</dt>
                <dd>
                  {covers.map((c) => (
                    <span class={`tst-cover ${changed.has(c) ? 'changed' : ''}`} key={c} title={changed.has(c) ? 'Modifié par la PR' : 'Non modifié par la PR'}>
                      <span class={`dot ${changed.has(c) ? changed.get(c) : ''}`} />
                      <FileLink path={c} />
                    </span>
                  ))}
                </dd>
              </>
            )}
            {(test.mocked?.length ?? 0) > 0 && (
              <>
                <dt title="Remplacés par un mock : importés mais pas réellement exécutés">Simule</dt>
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
      description={`Les tests qui accompagnent la PR : cas ajoutés ou retirés, code modifié sans test, tests désactivés ou focalisés. « Vérifie » signifie importé par le test ou apparié par convention de nommage : ce n’est pas une mesure de couverture.`}
    />
  );

  if (!t.changedTests.length && !t.untested.length && !t.disabled.length && !t.findings.length) {
    return (
      <div class="page tst">
        {head}
        <Card>
          <Empty icon="tests" title="Aucun test ni code source testable concerné">
            La PR ne modifie ni fichier de test ni code source applicatif (documentation, configuration, styles…).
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
            <span class="k">Fichiers de test modifiés</span>
            <span class="v num">{fmt(t.changedTests.length)}</span>
            <span class="h">
              <span class="tst-plus">+{fmt(casesAdded)}</span> / <span class="tst-minus">−{fmt(casesRemoved)}</span> cas
            </span>
          </div>
          <div class="card stat">
            <span class="k">Code modifié sans test</span>
            <span class={`v num ${t.untested.length ? 'tst-warn' : ''}`}>{fmt(t.untested.length)}</span>
            <span class="h">{t.untested.length ? `+${fmt(untestedLines)} lignes non accompagnées` : 'tout est accompagné'}</span>
          </div>
          <div class="card stat">
            <span class="k">Tests désactivés ajoutés</span>
            <span class={`v num ${t.disabled.some((d) => d.kind === 'only') ? 'tst-crit' : t.disabled.length ? 'tst-warn' : ''}`}>{fmt(t.disabled.length)}</span>
            <span class="h">{t.disabled.some((d) => d.kind === 'only') ? 'dont un .only : à retirer' : 'skip, only, todo…'}</span>
          </div>
        </div>
      </div>

      {t.findings.length > 0 && (
        <Card title="Points d’attention" icon="warning" flush actions={<Count n={t.findings.length} />}>
          <Findings findings={t.findings} />
        </Card>
      )}

      <section class="tst-section" aria-labelledby="tst-changed">
        <h2 id="tst-changed" class="tst-h2">
          Tests modifiés <Count n={t.changedTests.length} />
        </h2>
        {t.changedTests.length ? (
          <ul class="tst-cards">
            {t.changedTests.map((c) => (
              <TestCard key={c.file} test={c} changed={changed} disabled={t.disabled.filter((d) => d.file === c.file)} />
            ))}
          </ul>
        ) : (
          <Card>
            <Empty icon="warning" title="Aucun fichier de test modifié">
              Le code modifié par la PR n’est accompagné d’aucun test nouveau ou mis à jour.
            </Empty>
          </Card>
        )}
      </section>

      <Card title="Code modifié sans test" icon="files" flush actions={<span class="muted small">aucun test modifié ne l’importe ni ne porte son nom</span>}>
        {t.untested.length ? (
          <div class="scroll">
            <table class="table tst-untested">
              <thead>
                <tr>
                  <th>Fichier source</th>
                  <th class="tst-num">Lignes ajoutées</th>
                  <th>Test existant à mettre à jour</th>
                </tr>
              </thead>
              <tbody>
                {t.untested.map((u) => (
                  <tr key={u.file} class={u.critical ? 'critical' : ''}>
                    <td>
                      <span class="row wrap tst-file">
                        <FileLink path={u.file} />
                        {u.critical && <span class="badge critical">Zone critique</span>}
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
                    <td>{u.testFile ? <FileLink path={u.testFile} /> : <span class="muted small">Aucun test existant</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon="ok" title="Chaque fichier source modifié est accompagné d’un test" />
        )}
      </Card>

      {t.disabled.length > 0 && (
        <Card title="Tests désactivés ou focalisés ajoutés" icon="eye" flush actions={<Count n={t.disabled.length} severity={t.disabled.some((d) => d.kind === 'only') ? 'critical' : 'warning'} />}>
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
          Un fichier est « accompagné » quand un test enrichi par la PR l’importe directement (hors mocks) ou suit la convention de nommage (foo.test.ts ↔ foo.ts, test_foo.py ↔
          foo.py, foo_test.go ↔ foo.go, FooTest.java ↔ Foo.java). Pour une vraie couverture de lignes, publier un rapport lcov en CI.
        </span>
      </p>
    </div>
  );
}
