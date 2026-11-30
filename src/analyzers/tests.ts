// Spectre « Tests » : fichiers de test modifiés et cas ajoutés / retirés, code source modifié sans
// test qui l'accompagne, tests désactivés ou focalisés ajoutés, snapshots régénérés.
// ponytail: « couvert » = importé directement par un test modifié (hors mocks) ou apparié par
// convention de nommage. Ce n'est pas une mesure de couverture : brancher un rapport lcov
// (base vs head) si l'on veut des lignes réellement exécutées.

import picomatch from 'picomatch';
import { isCode, languageOf } from '../classify.js';
import type { AnalysisContext } from '../context.js';
import { addedLines } from '../diff.js';
import { resolveImport } from '../graph/imports.js';
import type { DisabledKind, DisabledTest, FileChange, FileKind, Finding, TestFileChange, TestsResult, UntestedChange } from '../types/index.js';
import { redact } from './security.js';
import { cmp, finding, insideLiteral, uniqueFindings } from './util.js';
import { list, tr } from '../i18n.js';

const MAX_TEXT = 120;

const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
/** Extrait affiché d'une ligne de test, secrets masqués (une fixture peut contenir un vrai jeton). */
const clip = (s: string) => {
  const t = redact(s.trim());
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t;
};
const quoteList = (names: string[], max = 3) => list(names.map((n) => tr(`« ${n} »`, `“${n}”`)), max);

// ───────────────────────────── familles de fichiers ─────────────────────────────

const JS_FAMILY = new Set(['typescript', 'javascript', 'vue', 'svelte', 'astro']);
const family = (p: string) => {
  const lang = languageOf(p);
  return lang && JS_FAMILY.has(lang) ? 'js' : lang;
};

const STORIES = /\.stories\.[cm]?[jt]sx?$|\.stories\.(mdx|svelte|vue)$/;
const SNAPSHOT = /\.snap$|(^|\/)__snapshots__\//;
/** Sources sans test unitaire attendu : déclarations de types, fichiers de configuration, HTML. */
const UNTESTABLE = /\.d\.[cm]?ts$|(^|\/)[^/]*\.config\.[cm]?[jt]s$|\.html?$/;

// ───────────────────────────── conventions de nommage ─────────────────────────────

/** `foo.test.ts` → `foo`, `test_foo.py` → `foo`, `foo_test.go` → `foo`, `FooTest.java` → `Foo`. */
export function testStem(p: string): string | undefined {
  const name = basename(p);
  const m =
    /^(.+?)\.(?:test|spec|e2e|cy)\.[cm]?[jt]sx?$/.exec(name) ??
    /^test_(.+)\.py$/.exec(name) ??
    /^(.+)_(?:test|spec)\.(?:py|go|rb|exs?)$/.exec(name) ??
    /^(.+?)(?:Tests?|IT|Spec)\.(?:java|kt|scala|cs|php|swift)$/.exec(name);
  return m?.[1];
}

/** `foo.ts` → `foo`, `foo.module.ts` → `foo.module`. */
const sourceStem = (p: string) => basename(p).replace(/\.[^.]+$/, '');

/** Proximité de deux chemins : segments de dossier en commun, gros bonus pour le même dossier. */
function proximity(a: string, b: string): number {
  if (dirname(a) === dirname(b)) return 1000;
  const segs = dirname(b).split('/');
  return dirname(a)
    .split('/')
    .filter((s) => s && segs.includes(s)).length;
}

/** Meilleur candidat unique (undefined si plusieurs candidats sont aussi proches : ambigu). */
function closest(from: string, candidates: string[]): string | undefined {
  let best: string[] = [];
  let score = -1;
  for (const c of candidates) {
    const s = proximity(from, c);
    if (s > score) [best, score] = [[c], s];
    else if (s === score) best.push(c);
  }
  return best.length === 1 ? best[0] : undefined;
}

// ───────────────────────────── cas de test ─────────────────────────────

const JS_CASE = /(?:^|[^\w.$])[xf]?(?:it|test|specify)(?:\.(?:only|skip|todo|concurrent|failing|fails|sequential|fixme))*\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
const RUBY_CASE = /^\s*(?:it|specify|scenario|example|test)\s*\(?\s*(['"])((?:\\.|(?!\1)[^\\\n])*)\1/gm;
const DEF_TEST = /^\s*(?:async\s+)?def\s+(test\w*)/gm;
const GO_TEST = /^func\s+((?:Test|Benchmark|Fuzz)\w+)\s*\(/gm;
const FUNC_TEST = /\bfunc(?:tion)?\s+(test\w*)\s*\(/g;
const JUNIT3 = /\bvoid\s+(test\w+)\s*\(/g;
/** Annotations / attributs qui marquent la méthode suivante comme test (JUnit, Kotlin, Rust, xUnit, NUnit, MSTest). */
const ANNOTATION = /@(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b|#\[(?:\w+::)?test\]|\[(?:Fact|Theory|Test|TestMethod|TestCase)\b/;
const METHOD = /\bfun\s+(`[^`]+`|\w+)\s*\(|\b(?:fn|void|Task)\s+(\w+)\s*\(/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#(?!\[)|<!--)/;

/** Noms des cas de test d'un fichier, dans l'ordre d'apparition (doublons conservés). */
export function extractTestCases(p: string, text: string | undefined): string[] {
  if (!text) return [];
  const lang = languageOf(p);
  const lines = text.split('\n').filter((l) => !COMMENT_LINE.test(l));
  const src = lines.join('\n');
  const out: string[] = [];
  const all = (re: RegExp, group = 1) => {
    for (const m of src.matchAll(re)) out.push(m[group]);
  };
  switch (lang) {
    case 'python':
      all(DEF_TEST);
      break;
    case 'ruby':
      all(RUBY_CASE, 2);
      all(DEF_TEST);
      break;
    case 'go':
      for (const m of src.matchAll(GO_TEST)) if (m[1] !== 'TestMain') out.push(m[1]);
      break;
    case 'php':
    case 'swift':
      all(FUNC_TEST);
      break;
    case 'java':
    case 'kotlin':
    case 'scala':
    case 'csharp':
    case 'rust': {
      let pending = 0;
      for (const l of lines) {
        if (ANNOTATION.test(l)) pending = 6; // la signature suit l'annotation de quelques lignes au plus
        const m = pending > 0 ? METHOD.exec(l.replace(ANNOTATION, '')) : null;
        if (m) {
          out.push((m[1] ?? m[2]).replace(/`/g, ''));
          pending = 0;
        } else if (pending > 0) pending--;
      }
      all(JUNIT3);
      if (lang === 'scala') all(JS_CASE, 2);
      break;
    }
    default:
      if (JS_FAMILY.has(lang ?? '') || lang === 'dart') all(JS_CASE, 2);
  }
  return out.map((n) => n.trim()).filter(Boolean);
}

/** Différence de multiensembles, ordre d'apparition conservé. */
function bagDiff(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const left = new Map<string, number>();
  for (const x of before) left.set(x, (left.get(x) ?? 0) + 1);
  const added: string[] = [];
  for (const x of after) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else added.push(x);
  }
  const removed: string[] = [];
  for (const x of before) {
    const n = left.get(x) ?? 0;
    if (n > 0) {
      removed.push(x);
      left.set(x, n - 1);
    }
  }
  return { added, removed };
}

// ───────────────────────────── tests désactivés ─────────────────────────────

const PREFIX = '(?:^|[^\\w.$])';
const CHAIN = '(?:it|test|describe|context|suite|specify)(?:\\.(?:describe|serial|parallel|concurrent|each))*';
const DISABLED: { kind: DisabledKind; re: RegExp; langs?: string[] }[] = [
  { kind: 'only', re: new RegExp(`${PREFIX}${CHAIN}\\.only\\s*\\(|${PREFIX}f(?:it|describe|context)\\s*\\(`) },
  { kind: 'todo', re: new RegExp(`${PREFIX}${CHAIN}\\.todo\\s*\\(`) },
  {
    kind: 'skip',
    re: new RegExp(
      `${PREFIX}${CHAIN}\\.(?:skip|fixme)\\s*\\(|${PREFIX}x(?:it|test|describe|context|specify)\\b\\s*[('"]|@Disabled\\b|@Ignore\\b|@pytest\\.mark\\.skip\\b|@unittest\\.skip|\\bpytest\\.skip\\s*\\(|\\bt\\.Skip(?:f|Now)?\\s*\\(|#\\[ignore\\]|\\[Ignore\\b|\\bSkip\\s*=\\s*"|\\bmarkTestSkipped\\s*\\(`,
    ),
  },
  { kind: 'skip', langs: ['ruby'], re: /^\s*(?:skip|pending)\b(?:\s+['"]|\s*\(|\s*$)/ },
];

export function disabledKind(line: string, lang: string | undefined): DisabledKind | undefined {
  if (COMMENT_LINE.test(line)) return undefined;
  return DISABLED.find((d) => {
    if (d.langs && !d.langs.includes(lang ?? '')) return false;
    const m = d.re.exec(line);
    // `it.only(` écrit dans une chaîne (fixture d'un test de test) n'est pas un test focalisé.
    return !!m && !insideLiteral(line, m.index + Math.max(0, m[0].search(/[\w@$]/)), lang !== 'python');
  })?.kind;
}

// ───────────────────────────── analyse ─────────────────────────────

export async function analyzeTests(ctx: AnalysisContext): Promise<TestsResult> {
  const kindOf = (p: string): FileKind => ctx.fileByPath.get(p)?.kind ?? ctx.classify(p);
  const isTestFile = (p: string) => kindOf(p) === 'test' && isCode(p) && !STORIES.test(p);
  const isSource = (p: string) => kindOf(p) === 'source' && isCode(p);

  const criticalGlob = ctx.map.critical.length ? picomatch(ctx.map.critical, { dot: true }) : () => false;
  const modules = new Map(ctx.map.modules.map((m) => [m.id, m]));
  const isCritical = (f: FileChange) => !!modules.get(f.module)?.critical || criticalGlob(f.path);

  // Index « nom de base → fichiers » pour les conventions de nommage, par côté (head / base).
  const indexes = new Map<string, { sources: Map<string, string[]>; tests: Map<string, string[]> }>();
  const indexOf = (side: 'head' | 'base') => {
    let idx = indexes.get(side);
    if (idx) return idx;
    idx = { sources: new Map(), tests: new Map() };
    for (const p of side === 'head' ? ctx.headPaths : ctx.basePaths) {
      if (/(^|\/)(node_modules|vendor|dist|build)\//.test(p)) continue;
      const stem = isTestFile(p) ? testStem(p) : isSource(p) ? sourceStem(p) : undefined;
      if (!stem) continue;
      const map = isTestFile(p) ? idx.tests : idx.sources;
      map.set(stem, [...(map.get(stem) ?? []), p]);
    }
    indexes.set(side, idx);
    return idx;
  };
  const sameFamily = (a: string, b: string) => family(a) === family(b) && (family(a) !== 'go' || dirname(a) === dirname(b));

  /** Modules remplacés par un mock dans un test JS (vi.mock / jest.mock). ponytail: pas de @patch Python. */
  const mockedOf = (test: string, side: 'head' | 'base'): Set<string> => {
    const out = new Set<string>();
    if (family(test) !== 'js') return out;
    const text = (side === 'head' ? ctx.readHead : ctx.readBase)(test) ?? '';
    for (const m of text.matchAll(/\b(?:vi|jest)\.(?:mock|doMock|unstable_mockModule)\s*\(\s*['"]([^'"\n]+)['"]/g)) {
      for (const target of resolveImport(ctx.env[side], test, { spec: m[1] })) out.add(target);
    }
    return out;
  };

  const coversCache = new Map<string, { covers: string[]; mocked: string[] }>();
  const coversOf = (test: string, side: 'head' | 'base') => {
    const key = `${side}\0${test}`;
    const cached = coversCache.get(key);
    if (cached) return cached;
    const mocked = mockedOf(test, side);
    const covers = new Set<string>();
    for (const d of ctx.graph[side].deps.get(test) ?? []) if (isSource(d) && !mocked.has(d)) covers.add(d);
    const stem = testStem(test);
    if (stem) {
      const match = closest(test, (indexOf(side).sources.get(stem) ?? []).filter((s) => sameFamily(test, s)));
      if (match && !mocked.has(match)) covers.add(match);
    }
    const res = { covers: [...covers].sort(), mocked: [...mocked].filter(isSource).sort() };
    coversCache.set(key, res);
    return res;
  };

  // ── Fichiers de test modifiés ──
  const changedTests: TestFileChange[] = [];
  const disabled: DisabledTest[] = [];
  const findings: Finding[] = [];
  const covered = new Set<string>();
  let testAdditions = 0;

  for (const f of ctx.files) {
    if (f.binary || !isTestFile(f.path) || (f.skippable && f.status !== 'renamed')) continue;
    try {
      const side = f.status === 'deleted' ? 'base' : 'head';
      // Noms de cas affichés tels quels (liste, constats) : secrets masqués comme le reste du rapport.
      const before = f.status === 'added' ? [] : extractTestCases(f.oldPath ?? f.path, ctx.readBase(f.oldPath ?? f.path)).map(redact);
      const after = f.status === 'deleted' ? [] : extractTestCases(f.path, ctx.readHead(f.path)).map(redact);
      const { added, removed } = bagDiff(before, after);
      const { covers, mocked } = coversOf(f.path, side);
      const entry: TestFileChange = {
        file: f.path,
        status: f.status,
        additions: f.additions,
        deletions: f.deletions,
        casesAdded: added,
        casesRemoved: removed,
        covers,
        cases: f.status === 'deleted' ? before.length : after.length,
      };
      if (mocked.length) entry.mocked = mocked;
      changedTests.push(entry);
      testAdditions += f.additions;
      // Seul un test enrichi (lignes ajoutées) « accompagne » le code qu'il importe.
      if (f.status !== 'deleted' && f.additions > 0 && !f.whitespaceOnly) for (const c of covers) covered.add(c);

      if (f.status === 'deleted') {
        const stillThere = covers.filter((c) => ctx.fileByPath.get(c)?.status !== 'deleted');
        findings.push(
          finding('tests', stillThere.length || !covers.length ? 'warning' : 'info', `test-deleted:${f.path}`, tr('Fichier de test supprimé', 'Test file deleted'), {
            detail: [
              before.length ? tr(`${before.length} cas de test disparaissent : ${quoteList(before)}.`, `${before.length} test case(s) disappear: ${quoteList(before)}.`) : tr('Aucun cas de test reconnu dans ce fichier.', 'No test case recognized in this file.'),
              stillThere.length ? tr(`Le code qu'il vérifiait existe toujours : ${stillThere.join(', ')}.`, `The code it checked still exists: ${stillThere.join(', ')}.`) : covers.length ? tr("Le code qu'il vérifiait est également supprimé.", 'The code it checked is deleted too.') : '',
            ]
              .filter(Boolean)
              .join(' '),
            file: f.path,
          }),
        );
      } else if (removed.length > added.length) {
        const n = removed.length - added.length;
        findings.push(
          finding('tests', 'warning', `cases-removed:${f.path}`, n > 1 ? tr(`${n} cas de test retirés`, `${n} test cases removed`) : tr('Cas de test retiré', 'Test case removed'), {
            detail: `${quoteList(removed)} — ${tr("vérifier qu'ils sont devenus inutiles et n'ont pas été supprimés pour faire passer la CI.", 'check that they became useless and were not deleted to make CI pass.')}`,
            file: f.path,
          }),
        );
      }

      // Tests désactivés / focalisés / à écrire, sur les lignes ajoutées uniquement.
      const lang = languageOf(f.path);
      const found: DisabledTest[] = [];
      for (const { line, text } of addedLines(f.hunks)) {
        const kind = disabledKind(text, lang);
        if (kind) found.push({ file: f.path, line, text: clip(text), kind });
      }
      disabled.push(...found);
      const byKind = (k: DisabledKind) => found.filter((d) => d.kind === k);
      const count = (list: DisabledTest[]) => (list.length > 1 ? tr(`\n(${list.length} occurrences dans ce fichier)`, `\n(${list.length} occurrences in this file)`) : '');
      const only = byKind('only');
      if (only.length) {
        findings.push(
          finding('tests', 'critical', `focused:${f.path}`, tr('Test focalisé ajouté (.only)', 'Focused test added (.only)'), {
            detail: `${only[0].text}${count(only)}\n${tr("Seul ce test s'exécute : le reste de la suite est ignoré et la CI peut passer au vert sans rien vérifier. À retirer avant la fusion.", 'Only this test runs: the rest of the suite is skipped and CI can go green without checking anything. Remove before merging.')}`,
            file: f.path,
            line: only[0].line,
          }),
        );
      }
      const skip = byKind('skip');
      if (skip.length) {
        findings.push(
          finding('tests', 'warning', `disabled:${f.path}`, skip.length > 1 ? tr(`${skip.length} tests désactivés`, `${skip.length} tests disabled`) : tr('Test désactivé', 'Test disabled'), {
            detail: `${skip[0].text}${count(skip)}\n${tr("Ce test ne s'exécute plus : s'assurer qu'il ne masque pas une régression et prévoir sa réactivation.", 'This test no longer runs: make sure it does not hide a regression and plan to re-enable it.')}`,
            file: f.path,
            line: skip[0].line,
          }),
        );
      }
      const todo = byKind('todo');
      if (todo.length) {
        findings.push(
          finding('tests', 'info', `todo:${f.path}`, todo.length > 1 ? tr(`${todo.length} tests à écrire (todo)`, `${todo.length} tests to write (todo)`) : tr('Test à écrire (todo)', 'Test to write (todo)'), {
            detail: `${todo[0].text}${count(todo)}`,
            file: f.path,
            line: todo[0].line,
          }),
        );
      }
    } catch {
      // Un fichier de test inattendu ne doit jamais faire échouer le rapport.
    }
  }

  // ── Code source modifié sans test qui l'accompagne ──
  const untested: UntestedChange[] = [];
  let sourceAdditions = 0;
  for (const f of ctx.files) {
    if (f.kind !== 'source' || !isCode(f.path) || f.skippable || f.binary || UNTESTABLE.test(f.path)) continue;
    if (f.status === 'deleted' || f.additions === 0) continue;
    sourceAdditions += f.additions;
    if (covered.has(f.path)) continue;
    const entry: UntestedChange = { file: f.path, additions: f.additions };
    try {
      // Test existant (non mis à jour) : il importe ce fichier ou suit la convention de nommage.
      const byImport = [...(ctx.graph.head.rdeps.get(f.path) ?? [])].filter((t) => isTestFile(t) && coversOf(t, 'head').covers.includes(f.path));
      const byName = (indexOf('head').tests.get(sourceStem(f.path)) ?? []).filter((t) => sameFamily(t, f.path) && coversOf(t, 'head').covers.includes(f.path));
      const conventional = closest(f.path, byName);
      const testFile = conventional ?? [...byImport].sort((a, b) => proximity(f.path, b) - proximity(f.path, a) || cmp(a, b))[0];
      if (testFile) entry.testFile = testFile;
    } catch {
      /* recherche du test associé : best effort */
    }
    if (isCritical(f)) entry.critical = true;
    untested.push(entry);

    if (entry.critical) {
      const mod = modules.get(f.module);
      const mockedBy = changedTests.filter((t) => t.mocked?.includes(f.path)).map((t) => t.file);
      findings.push(
        finding('tests', 'warning', `critical-untested:${f.path}`, tr('Code critique modifié sans test', 'Critical code changed without tests'), {
          detail: [
            tr(
              `+${f.additions} lignes dans ${mod?.critical ? `le module critique ${mod.name}` : 'une zone critique'} sans test modifié qui l'exerce.`,
              `+${f.additions} lines in ${mod?.critical ? `critical module ${mod.name}` : 'a critical area'} without a changed test exercising it.`,
            ),
            mockedBy.length ? tr(`${mockedBy.join(', ')} le remplace par un mock : il n'y est pas réellement exécuté.`, `${mockedBy.join(', ')} replaces it with a mock: it is not actually executed there.`) : '',
            entry.testFile
              ? tr(`Compléter ${entry.testFile}, qui le couvre déjà.`, `Extend ${entry.testFile}, which already covers it.`)
              : mockedBy.length
                ? tr('Ajouter un test qui exerce le vrai code.', 'Add a test that exercises the real code.')
                : tr("Aucun test existant ne l'importe : en ajouter un.", 'No existing test imports it: add one.'),
          ]
            .filter(Boolean)
            .join(' '),
          file: f.path,
          line: addedLines(f.hunks)[0]?.line,
        }),
      );
    }
  }

  // ── Snapshots régénérés ──
  const snapshots = ctx.files.filter((f) => SNAPSHOT.test(f.path)).map((f) => f.path).sort();
  if (snapshots.length) {
    findings.push(
      finding('tests', 'info', 'snapshots', snapshots.length > 1 ? tr(`${snapshots.length} fichiers de snapshots régénérés`, `${snapshots.length} snapshot files regenerated`) : tr('Snapshot régénéré', 'Snapshot regenerated'), {
        detail: tr('Une mise à jour en bloc (--update) accepte toutes les différences : vérifier dans le diff que les changements de rendu sont voulus.', 'A bulk update (--update) accepts every difference: check in the diff that the rendering changes are intended.'),
        file: snapshots[0],
      }),
    );
  }

  changedTests.sort((a, b) => cmp(a.file, b.file));
  untested.sort((a, b) => b.additions - a.additions || cmp(a.file, b.file));
  disabled.sort((a, b) => cmp(a.file, b.file) || a.line - b.line);
  return {
    changedTests,
    untested,
    ratio: sourceAdditions ? Math.round((testAdditions / sourceAdditions) * 1000) / 1000 : 0,
    disabled,
    findings: uniqueFindings(findings),
    testAdditions,
    sourceAdditions,
    snapshots,
  };
}
