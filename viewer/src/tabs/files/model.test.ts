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
  it('agrège tous les spectres, dédoublonne et trie par sévérité puis spectre', () => {
    const list = collectFindings({
      tests: { findings: [f('tests.a', 'warning', { spectrum: 'tests' })] },
      security: { findings: [f('security.b', 'critical', { spectrum: 'security' }), f('security.b', 'critical', { spectrum: 'security' })] },
      architecture: { findings: [f('arch.c', 'warning'), f('arch.d', 'info')] },
    });
    expect(list.map((x) => x.id)).toEqual(['security.b', 'arch.c', 'tests.a', 'arch.d']);
  });

  it('tolère un spectre absent ou mal formé', () => {
    const broken = { ui: undefined, api: { findings: 'oops' }, database: {} } as unknown as Parameters<typeof collectFindings>[0];
    expect(collectFindings(broken)).toEqual([]);
  });

  it('maxSeverity et findingsByFile', () => {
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
    file('src/api/orders.ts', { module: 'api', oldPath: 'src/api/commandes.ts', status: 'renamed' }),
    file('src/ui/Button.tsx', { module: 'ui' }),
    file('package-lock.json', { kind: 'lockfile', module: '~(racine)', skippable: 'Lockfile régénéré' }),
  ];
  const byFile = findingsByFile([f('x', 'warning', { file: 'src/ui/Button.tsx' })]);
  const name = moduleNamer([{ id: 'api', name: 'API publique' }, { id: 'ui', name: 'Composants' }]);
  const paths = (list: FileChange[]) => list.map((x) => x.path);

  it('combine recherche multi-termes (chemin et ancien chemin), type, statut, survol, constats et module', () => {
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, query: 'API  ts' }, byFile))).toEqual(['src/api/users.ts', 'src/api/orders.ts']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, query: 'commandes' }, byFile))).toEqual(['src/api/orders.ts']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, kind: 'docs' }, byFile))).toEqual(['README.md']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, status: 'added' }, byFile))).toEqual(['src/api/users.ts']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, hideSkim: true }, byFile))).not.toContain('package-lock.json');
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, withFindings: true }, byFile))).toEqual(['src/ui/Button.tsx']);
    expect(paths(filterFiles(files, { ...EMPTY_FILTER, module: 'api' }, byFile))).toEqual(['src/api/users.ts', 'src/api/orders.ts']);
  });

  it('regroupe par dossier (racine en premier, fichiers triés)', () => {
    const groups = groupFiles(files, 'dir', name);
    expect(groups.map((g) => [g.label, paths(g.files)])).toEqual([
      ['Racine du dépôt', ['package-lock.json', 'README.md']],
      ['src/api/', ['src/api/orders.ts', 'src/api/users.ts']],
      ['src/ui/', ['src/ui/Button.tsx']],
    ]);
  });

  it('regroupe par module avec les noms de la cartographie', () => {
    expect(groupFiles(files, 'module', name).map((g) => [g.id, g.label, g.files.length])).toEqual([
      ['api', 'API publique', 2],
      ['ui', 'Composants', 1],
      ['~(racine)', 'Racine du dépôt', 2],
    ]);
  });
});

describe('guide et progression', () => {
  const guide: GuideItem[] = [
    { path: 'lock', group: 'skim', order: 3, reasons: [], findings: 0, severity: 'none' },
    { path: 'b.ts', group: 'core', order: 1, reasons: [], findings: 0, severity: 'none' },
    { path: 'schema.sql', group: 'contracts', order: 0, reasons: [], findings: 1, severity: 'critical' },
    { path: 'b.test.ts', group: 'tests', order: 2, reasons: [], findings: 0, severity: 'none' },
  ];
  const files = new Map(
    [file('schema.sql', { additions: 30 }), file('b.ts', { additions: 60 }), file('b.test.ts', { additions: 10 }), file('lock', { additions: 500 })].map((x) => [x.path, x]),
  );

  it('sections dans l’ordre de lecture', () => {
    expect(guideSections(guide).map((s) => [s.group, s.items.map((i) => i.path)])).toEqual([
      ['contracts', ['schema.sql']],
      ['core', ['b.ts']],
      ['tests', ['b.test.ts']],
      ['skim', ['lock']],
    ]);
  });

  it('progression hors « À survoler » et temps restant proportionnel aux lignes', () => {
    expect(reviewProgress(guide, files, new Set(), 20)).toEqual({ total: 3, done: 0, remainingMinutes: 20 });
    // 60 lignes relues sur 100 → reste 40 % de 20 min.
    expect(reviewProgress(guide, files, new Set(['b.ts', 'lock']), 20)).toEqual({ total: 3, done: 1, remainingMinutes: 8 });
    expect(reviewProgress(guide, files, new Set(['b.ts', 'schema.sql', 'b.test.ts']), 20)).toEqual({ total: 3, done: 3, remainingMinutes: 0 });
    // Reste un fichier minuscule : jamais « 0 min » tant qu'il reste du travail.
    expect(reviewProgress(guide, files, new Set(['b.ts', 'schema.sql']), 5).remainingMinutes).toBe(1);
  });

  it('stepThrough borne la navigation et part du premier élément', () => {
    const list = ['a', 'b', 'c'];
    expect(stepThrough(list, undefined, 1)).toBe('a');
    expect(stepThrough(list, 'zz', -1)).toBe('a');
    expect(stepThrough(list, 'b', 1)).toBe('c');
    expect(stepThrough(list, 'c', 1)).toBe('c');
    expect(stepThrough(list, 'a', -1)).toBe('a');
    expect(stepThrough([], 'a', 1)).toBeUndefined();
  });
});

describe('textes et liens', () => {
  it('cleanBody retire les commentaires de gabarit et normalise les sauts de ligne', () => {
    expect(cleanBody('<!-- gabarit -->\r\nRésumé  \r\n\r\n\r\n\r\nDétail')).toBe('Résumé\n\nDétail');
    expect(cleanBody(undefined)).toBe('');
  });

  it('bodyLines réduit le Markdown à du texte brut lisible, sans HTML', () => {
    const md = [
      '<!-- gabarit -->',
      '## Contexte ##',
      'Voir [le ticket](https://jira/ABC-1) et **surtout** `price()`.',
      '![capture](https://img/x.png)',
      '',
      '',
      '- Remises',
      '* Paiement <b>fractionné</b>',
      '---',
      '> Citation',
      '```ts',
      '**pas du markdown** [x](y)',
      '```',
      '',
    ].join('\n');
    expect(bodyLines(md)).toEqual([
      { text: 'Contexte', heading: true },
      { text: 'Voir le ticket et surtout price().' },
      { text: '' },
      { text: 'Remises', item: true },
      { text: 'Paiement fractionné', item: true },
      { text: 'Citation' },
      { text: '**pas du markdown** [x](y)' },
    ]);
    expect(bodyLines(undefined)).toEqual([]);
    expect(bodyLines('<script>alert(1)</script>Texte')).toEqual([{ text: 'alert(1)Texte' }]);
  });

  it('previewLines borne le nombre de lignes et de caractères', () => {
    const lines = bodyLines('Un\n\nDeux\nTrois\nQuatre');
    expect(previewLines(lines, 10, 1000)).toEqual({ lines, truncated: false });
    expect(previewLines(lines, 2, 1000)).toEqual({ lines: [{ text: 'Un' }, { text: '' }, { text: 'Deux' }], truncated: true });
    const long = previewLines(bodyLines('Une phrase assez longue pour être coupée proprement'), 6, 20);
    expect(long).toEqual({ lines: [{ text: 'Une phrase assez…' }], truncated: true });
  });

  it('safeUrl refuse tout sauf http(s)', () => {
    expect(safeUrl('https://github.com/acme/shop/pull/1')).toBe('https://github.com/acme/shop/pull/1');
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl(undefined)).toBeUndefined();
  });
});

// Contrat réel : un rapport produit par la CLI sur un vrai dépôt git temporaire.
describe('sur un rapport réel', () => {
  let report: Report;
  let cleanup = () => {};
  beforeAll(async () => {
    // ponytail: import dynamique non typé pour que `tsc -p viewer` ne vérifie pas le code Node de test/helpers.ts.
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

  it('chaque fichier du rapport apparaît une seule fois dans le guide et dans les groupes', () => {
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

  it('la progression couvre exactement les fichiers à relire', () => {
    const byPath = new Map(report.files.map((x) => [x.path, x]));
    const all = new Set(report.files.map((x) => x.path));
    const p = reviewProgress(report.guide, byPath, all, report.summary.reviewMinutes);
    expect(p.total).toBe(report.guide.filter((g) => g.group !== 'skim').length);
    expect(p.done).toBe(p.total);
    expect(p.remainingMinutes).toBe(0);
    const none = reviewProgress(report.guide, byPath, new Set(), report.summary.reviewMinutes);
    expect(none.remainingMinutes).toBe(p.total ? Math.max(1, report.summary.reviewMinutes) : 0);
  });

  it('les constats agrégés correspondent à ceux des spectres', () => {
    const ids = new Set(SPECTRUM_ORDER.flatMap((s) => report[s].findings.map((x) => x.id)));
    expect(collectFindings(report)).toHaveLength(ids.size);
  });
});
