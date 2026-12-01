import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FileChange, Finding, GuideItem, Report } from '../../../../src/types/index.js';
import {
  bodyLines, cleanBody, collectFindings, EMPTY_FILTER, filterFiles, findingsByFile, groupFiles, guideSections, maxSeverity, moduleNamer,
  previewLines, reviewProgress, safeUrl, SPECTRUM_ORDER, stepThrough,
} from './model';

function file(path: string, extra: Partial<FileChange> = {}): FileChange {
  return {
    path, module: 'core', additions: 1, deletions: 0, status: 'modified', kind: 'source', binary: false, whitespaceOnly: false, hunks: [], ...extra,
  };
}

const f = (id: string, severity: Finding['severity'], extra: Partial<Finding> = {}): Finding => ({ id, spectrum: 'architecture', severity, title: id, ...extra });

describe('collectFindings', () => {
  it('aggregates all spectra, deduplicates and sorts by severity then spectrum', () => {
    const list = collectFindings({
      tests: { findings: [f('tests.a', 'warning', { spectrum: 'tests' })] },
      security: { findings: [f('security.b', 'critical', { spectrum: 'security' }), f('security.b', 'critical', { spectrum: 'security' })] },
      architecture: { findings: [f('arch.c', 'warning'), f('arch.d', 'info')] },
    });
    expect(list.map((x) => x.id)).toEqual(['security.b', 'arch.c', 'tests.a', 'arch.d']);
  });

  it('tolerates an absent or malformed spectrum', () => {
    const broken = { ui: undefined, api: { findings: 'oops' }, database: {} } as unknown as Parameters<typeof collectFindings>[0];
    expect(collectFindings(broken)).toEqual([]);
  });

  it('maxSeverity and findingsByFile', () => {
    const list = [f('a', 'info', { file: 'x.ts' }), f('b', 'critical', { file: 'x.ts' }), f('c', 'warning')];
    expect(maxSeverity(list)).toBe('critical');
    expect(maxSeverity([])).toBe('none');
    const byFile = findingsByFile(list);
    expect([...byFile.keys()]).toEqual(['x.ts']);
    expect(byFile.get('x.ts')?.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('filterFiles / groupFiles', () => {
  const files = [
    file('README.md', { kind: 'docs', module: '~(racine)' }),
    file('src/api/users.ts', { module: 'api', status: 'added' }),
    file('src/api/orders.ts', { module: 'api', oldPath: 'src/api/legacy-orders.ts', status: 'renamed' }),
    file('src/ui/Button.tsx', { module: 'ui' }),
    file('package-lock.json', { kind: 'lockfile', module: '~(racine)', skippable: 'Regenerated lockfile' }),
  ];
  const byFile = findingsByFile([f('x', 'warning', { file: 'src/ui/Button.tsx' })]);
  const name = moduleNamer([{ id: 'api', name: 'Public API' }, { id: 'ui', name: 'Components' }]);
  const paths = (list: FileChange[]) => list.map((x) => x.path);

  it('combines multi-term search (path and former path), kind, status, skim, findings and module', () => {
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, query: 'API  ts' }, byFile))).toEqual(['src/api/users.ts', 'src/api/orders.ts']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, query: 'legacy' }, byFile))).toEqual(['src/api/orders.ts']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, kind: 'docs' }, byFile))).toEqual(['README.md']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, status: 'added' }, byFile))).toEqual(['src/api/users.ts']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, hideSkim: true }, byFile))).not.toContain('package-lock.json');
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, withFindings: true }, byFile))).toEqual(['src/ui/Button.tsx']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, module: 'api' }, byFile))).toEqual(['src/api/users.ts', 'src/api/orders.ts']);
  });

  it('groups by folder (root first, files sorted)', () => {
    const groups = groupFiles(files, 'dir', name);
    expect(groups.map((g) => [g.label, paths(g.files)])).toEqual([
      ['Repository root', ['package-lock.json', 'README.md']],
      ['src/api/', ['src/api/orders.ts', 'src/api/users.ts']],
      ['src/ui/', ['src/ui/Button.tsx']],
    ]);
  });

  it('groups by module with the map names', () => {
    expect(groupFiles(files, 'module', name).map((g) => [g.id, g.label, g.files.length])).toEqual([
      ['ui', 'Components', 1],
      ['api', 'Public API', 2],
      ['~(racine)', 'Repository root', 2],
    ]);
  });
});

describe('guide and progress', () => {
  const guide: GuideItem[] = [
    { path: 'lock', group: 'skim', order: 3, reasons: [], findings: 0, severity: 'none' },
    { path: 'b.ts', group: 'core', order: 1, reasons: [], findings: 0, severity: 'none' },
    { path: 'schema.sql', group: 'contracts', order: 0, reasons: [], findings: 1, severity: 'critical' },
    { path: 'b.test.ts', group: 'tests', order: 2, reasons: [], findings: 0, severity: 'none' },
  ];
  const files = new Map(
    [file('schema.sql', { additions: 30 }), file('b.ts', { additions: 60 }), file('b.test.ts', { additions: 10 }), file('lock', { additions: 500 })].map((x) => [x.path, x]),
  );

  it('sections in reading order', () => {
    expect(guideSections(guide).map((s) => [s.group, s.items.map((i) => i.path)])).toEqual([
      ['contracts', ['schema.sql']],
      ['core', ['b.ts']],
      ['tests', ['b.test.ts']],
      ['skim', ['lock']],
    ]);
  });

  it('progress excluding “To skim” and remaining time proportional to lines', () => {
    expect(reviewProgress(guide, files, new Set(), 20)).toEqual({ total: 3, done: 0, remainingMinutes: 20 });
    // 60 lines reviewed out of 100 → 40% of 20 min remain.
    expect(reviewProgress(guide, files, new Set(['b.ts', 'lock']), 20)).toEqual({ total: 3, done: 1, remainingMinutes: 8 });
    expect(reviewProgress(guide, files, new Set(['b.ts', 'schema.sql', 'b.test.ts']), 20)).toEqual({ total: 3, done: 3, remainingMinutes: 0 });
    // A tiny file remains: never “0 min” while work remains.
    expect(reviewProgress(guide, files, new Set(['b.ts', 'schema.sql']), 5).remainingMinutes).toBe(1);
  });

  it('stepThrough bounds navigation and starts from the first element', () => {
    const list = ['a', 'b', 'c'];
    expect(stepThrough(list, undefined, 1)).toBe('a');
    expect(stepThrough(list, 'zz', -1)).toBe('a');
    expect(stepThrough(list, 'b', 1)).toBe('c');
    expect(stepThrough(list, 'c', 1)).toBe('c');
    expect(stepThrough(list, 'a', -1)).toBe('a');
    expect(stepThrough([], 'a', 1)).toBeUndefined();
  });
});

describe('texts and links', () => {
  it('cleanBody removes template comments and normalizes line breaks', () => {
    expect(cleanBody('<!-- template -->\r\nSummary  \r\n\r\n\r\n\r\nDetail')).toBe('Summary\n\nDetail');
    expect(cleanBody(undefined)).toBe('');
  });

  it('bodyLines reduces Markdown to readable plain text, without HTML', () => {
    const md = [
      '<!-- template -->',
      '## Context ##',
      'See [the ticket](https://jira/ABC-1) and **above all** `price()`.',
      '![screenshot](https://img/x.png)',
      '',
      '',
      '- Discounts',
      '* Split <b>payment</b>',
      '---',
      '> Quote',
      '```ts',
      '**not markdown** [x](y)',
      '```',
      '',
    ].join('\n');
    expect(bodyLines(md)).toEqual([
      { text: 'Context', heading: true },
      { text: 'See the ticket and above all price().' },
      { text: '' },
      { text: 'Discounts', item: true },
      { text: 'Split payment', item: true },
      { text: 'Quote' },
      { text: '**not markdown** [x](y)' },
    ]);
    expect(bodyLines(undefined)).toEqual([]);
    expect(bodyLines('<script>alert(1)</script>Text')).toEqual([{ text: 'alert(1)Text' }]);
  });

  it('previewLines bounds the number of lines and characters', () => {
    const lines = bodyLines('One\n\nTwo\nThree\nFour');
    expect(previewLines(lines, 10, 1000)).toEqual({ lines, truncated: false });
    expect(previewLines(lines, 2, 1000)).toEqual({ lines: [{ text: 'One' }, { text: '' }, { text: 'Two' }], truncated: true });
    const long = previewLines(bodyLines('A rather long sentence meant to be cut cleanly'), 6, 20);
    expect(long).toEqual({ lines: [{ text: 'A rather long…' }], truncated: true });
  });

  it('safeUrl refuse tout sauf http(s)', () => {
    expect(safeUrl('https://github.com/acme/shop/pull/1')).toBe('https://github.com/acme/shop/pull/1');
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl(undefined)).toBeUndefined();
  });
});

// Real contract: a report produced by the CLI on a real temporary git repository.
describe('on a real report', () => {
  let report: Report;
  let cleanup = () => {};
  beforeAll(async () => {
    // ponytail: untyped dynamic import so `tsc -p viewer` does not check the Node code of test/helpers.ts.
    const helpers = '../../../../test/helpers.js';
    const mod = (await import(/* @vite-ignore */ helpers)) as {
      makeReport: (base: Record<string, string | null>, head: Record<string, string | null>) => Promise<{ report: Report }>;
      cleanup: () => void;
    };
    cleanup = mod.cleanup;
    ({ report } = await mod.makeReport(
      {
        'src/lib/price.ts': 'export function price(n: number) {\n  return n;\n}\n',
        'src/app/page.ts': "import { price } from '../lib/price';\nexport const page = () => price(1);\n",
        'package.json': '{ "name": "demo", "dependencies": { "left-pad": "1.0.0" } }\n',
      },
      {
        'src/lib/price.ts': 'export function price(n: number, discount = 0) {\n  return n * (1 - discount);\n}\nexport const VAT = 0.2;\n',
        'src/app/page.ts': "import { price } from '../lib/price';\nexport const page = () => price(1, 0.1);\n",
        'src/lib/price.test.ts': "import { price } from './price';\nprice(2);\n",
        'package.json': '{ "name": "demo", "dependencies": { "left-pad": "1.1.0" } }\n',
      },
    ));
  });
  afterAll(() => cleanup());

  it('each file of the report appears exactly once in the guide and in groups', () => {
    const paths = report.files.map((x) => x.path).sort();
    expect(paths.length).toBeGreaterThan(0);
    const fromGuide = guideSections(report.guide).flatMap((s) => s.items.map((i) => i.path));
    expect([...fromGuide].sort()).toEqual(paths);
    const name = moduleNamer(report.architecture?.modules);
    for (const by of ['dir', 'module'] as const) {
      const grouped = groupFiles(report.files, by, name).flatMap((g) => g.files.map((x) => x.path));
      expect([...grouped].sort()).toEqual(paths);
    }
  });

  it('progress covers exactly the files to review', () => {
    const byPath = new Map(report.files.map((x) => [x.path, x]));
    const all = new Set(report.files.map((x) => x.path));
    const p = reviewProgress(report.guide, byPath, all, report.summary.reviewMinutes);
    expect(p.total).toBe(report.guide.filter((g) => g.group !== 'skim').length);
    expect(p.done).toBe(p.total);
    expect(p.remainingMinutes).toBe(0);
    const none = reviewProgress(report.guide, byPath, new Set(), report.summary.reviewMinutes);
    expect(none.remainingMinutes).toBe(p.total ? Math.max(1, report.summary.reviewMinutes) : 0);
  });

  it('aggregated findings match those of the spectra', () => {
    const ids = new Set(SPECTRUM_ORDER.flatMap((s) => report[s].findings.map((x) => x.id)));
    expect(collectFindings(report)).toHaveLength(ids.size);
  });
});
