import { rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createClassifier, parseGitattributes } from '../src/classify.js';
import { buildContext } from '../src/context.js';
import { parsePatch } from '../src/diff.js';
import { repoName } from '../src/git.js';
import { upsertComment } from '../src/github.js';
import { createResolverEnv, fileDeps } from '../src/graph/imports.js';
import { diffSymbols } from '../src/graph/symbols.js';
import { detectMap, escapeGlob, guessLayer } from '../src/map/detect.js';
import { createModuleResolver, mergeAgentsSkillsConfig } from '../src/map/project.js';
import { renderHtml } from '../src/render/html.js';
import { COMMENT_MARKER, renderMarkdown } from '../src/render/markdown.js';
import type { FileChange, Report } from '../src/types/index.js';
import { cleanup, gitIn, makeContext, makeRepo, makeReport } from './helpers.js';

afterAll(cleanup);

describe('parsePatch', () => {
  it('parse les hunks et numérote les lignes', () => {
    const [chunk] = parsePatch(
      ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -1,3 +1,3 @@ fn', ' a', '-b', '+c', ' d'].join('\n'),
    );
    expect(chunk.additions).toBe(1);
    expect(chunk.deletions).toBe(1);
    expect(chunk.hunks[0].header).toBe('fn');
    expect(chunk.hunks[0].lines.map((l) => [l.type, l.oldLine, l.newLine])).toEqual([
      ['ctx', 1, 1],
      ['del', 2, undefined],
      ['add', undefined, 2],
      ['ctx', 3, 3],
    ]);
  });
});

describe('classify', () => {
  const classify = createClassifier({ generatedGlobs: parseGitattributes('src/gen/** linguist-generated=true').generated });
  it.each([
    ['package-lock.json', 'lockfile'],
    ['src/gen/api.ts', 'generated'],
    ['src/app.test.ts', 'test'],
    ['db/migrate/20240101_add_users.rb', 'migration'],
    ['prisma/schema.prisma', 'schema'],
    ['.github/workflows/ci.yml', 'ci'],
    ['Dockerfile', 'infra'],
    ['src/styles/main.css', 'style'],
    ['README.md', 'docs'],
    ['src/index.ts', 'source'],
    ['tsconfig.json', 'config'],
    ['locales/fr.json', 'i18n'],
  ])('%s → %s', (p, kind) => expect(classify(p)).toBe(kind));
});

describe('imports', () => {
  const files: Record<string, string> = {
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@app/*": ["src/*"] } } // commentaire\n}',
    'src/a.ts': "import { b } from './b.js';\nimport x from '@app/c';\nimport React from 'react';\nconst d = await import('./d');",
    'src/b.ts': 'export const b = 1;',
    'src/c/index.tsx': 'export default 1;',
    'src/d.js': '',
    'app/models.py': 'from .utils import helper\nfrom app import services\n',
    'app/utils.py': '',
    'app/services/__init__.py': '',
    'go.mod': 'module example.com/shop\n',
    'cmd/main.go': 'package main\nimport (\n  "fmt"\n  "example.com/shop/internal/cart"\n)\n',
    'internal/cart/cart.go': 'package cart',
  };
  const env = createResolverEnv(Object.keys(files), (p) => files[p]);
  it('résout TS (relatif, .js→.ts, alias, dynamique) et ignore les paquets externes', () => {
    expect([...fileDeps(env, 'src/a.ts', files['src/a.ts'])].sort()).toEqual(['src/b.ts', 'src/c/index.tsx', 'src/d.js']);
  });
  it('résout Python (relatif et sous-module)', () => {
    expect([...fileDeps(env, 'app/models.py', files['app/models.py'])].sort()).toEqual(['app/services/__init__.py', 'app/utils.py']);
  });
  it('résout Go via go.mod', () => {
    expect([...fileDeps(env, 'cmd/main.go', files['cmd/main.go'])]).toEqual(['internal/cart/cart.go']);
  });
});

describe('symbols', () => {
  it('détecte ajouts, suppressions et changements de signature', () => {
    const before = 'export function a(x: number) {}\nexport const b = 1;\nexport class C {}';
    const after = 'export function a(x: number, y: string) {}\nexport class C {}\nexport type D = string;';
    expect(diffSymbols('f.ts', before, after).map((s) => `${s.change}:${s.name}`).sort()).toEqual(['added:D', 'modified:a', 'removed:b']);
  });
});

describe('cartographie', () => {
  it('détecte des modules et couches à partir de l’arborescence', () => {
    const paths = ['package.json', 'src/components/Button.tsx', 'src/components/Card.tsx', 'src/api/users.ts', 'src/db/client.ts', 'src/auth/session.ts', 'src/index.ts', '.github/workflows/ci.yml'];
    const map = detectMap(paths, (p) => (p === 'package.json' ? '{"name":"shop"}' : undefined));
    const moduleOf = createModuleResolver(map);
    expect(map.project.name).toBe('shop');
    const byId = Object.fromEntries(map.modules.map((m) => [m.id, m]));
    expect(moduleOf('src/components/Button.tsx')).toBe('src-components');
    expect(byId['src-components'].layer).toBe('ui');
    expect(byId['src-api'].layer).toBe('api');
    expect(byId['src-db'].layer).toBe('data');
    expect(byId['src-auth'].critical).toBe(true);
    expect(moduleOf('src/index.ts')).toBe('src');
    expect(moduleOf('.github/workflows/ci.yml')).toBe('github');
  });
});

describe('contexte git', () => {
  it('construit les fichiers modifiés, renommages, formatage et graphes', () => {
    const ctx = makeContext(
      {
        'src/a.ts': "import { b } from './b';\nexport const a = b;\n",
        'src/b.ts': 'export const b = 1;\n',
        'src/old.ts': 'export const keep = "x";\n'.repeat(5),
        'src/fmt.ts': 'export const x = 1;\n',
        'package-lock.json': '{}\n',
      },
      {
        'src/a.ts': "import { b } from './b';\nimport { c } from './c';\nexport const a = b + c;\n",
        'src/c.ts': 'export const c = 2;\n',
        'src/old.ts': null,
        'src/new.ts': 'export const keep = "x";\n'.repeat(5),
        'src/fmt.ts': 'export const x  =  1;\n',
        'package-lock.json': '{ "a": 1 }\n',
      },
    );
    const byPath = Object.fromEntries(ctx.files.map((f) => [f.path, f]));
    expect(byPath['src/new.ts'].status).toBe('renamed');
    expect(byPath['src/new.ts'].skippable).toBeDefined();
    expect(byPath['src/fmt.ts'].whitespaceOnly).toBe(true);
    expect(byPath['package-lock.json'].kind).toBe('lockfile');
    expect(byPath['src/a.ts'].symbols?.map((s) => s.change)).toEqual(['modified']);
    expect([...ctx.graph.head.deps.get('src/a.ts')!].sort()).toEqual(['src/b.ts', 'src/c.ts']);
    expect([...ctx.graph.base.deps.get('src/a.ts')!]).toEqual(['src/b.ts']);
    expect(ctx.head.date).toBe('2026-01-01T10:00:00Z');
  });

  it('produit un rapport déterministe', async () => {
    const base = { 'src/a.ts': 'export const a = 1;\n' };
    const head = { 'src/a.ts': 'export const a = 2;\n', 'src/b.ts': "import { a } from './a';\n" };
    const one = (await makeReport(base, head)).report;
    const two = (await makeReport(base, head)).report;
    const strip = (r: typeof one) => JSON.stringify({ ...r, base: { ...r.base, sha: '', shortSha: '' }, head: { ...r.head, sha: '', shortSha: '' }, commits: [], repo: {} });
    expect(strip(one)).toBe(strip(two));
    expect(one.summary.files).toBe(2);
  });
});

describe('faux positifs dans les littéraux', () => {
  it('insideLiteral repère chaînes et regex', async () => {
    const { insideLiteral } = await import('../src/analyzers/util.js');
    const line = `const re = /\\beval\\s*\\(/; const s = 'it.only(x)'; eval(code);`;
    expect(insideLiteral(line, line.indexOf('eval'))).toBe(true);
    expect(insideLiteral(line, line.indexOf('it.only'))).toBe(true);
    expect(insideLiteral(line, line.lastIndexOf('eval'))).toBe(false);
    expect(insideLiteral('const a = b / c; eval(x)', 18)).toBe(false);
  });

  it('ne signale pas du code dangereux ni un .only écrits dans des chaînes', async () => {
    const { analyzeSecurity } = await import('../src/analyzers/security.js');
    const { analyzeTests } = await import('../src/analyzers/tests.js');
    const ctx = makeContext(
      { 'src/a.ts': 'export const a = 1;\n', 'test/a.test.ts': "import { it } from 'vitest';\n" },
      {
        'src/a.ts': "export const a = 1;\nconst RULE = /\\beval\\s*\\(/;\nconst fixture = '<div dangerouslySetInnerHTML={{ __html: x }} />';\nexport const run = (code: string) => eval(code);\n",
        'test/a.test.ts': "import { it } from 'vitest';\nconst src = \"it.only('x', () => {})\";\nit('ok', () => {});\n",
      },
    );
    const sec = await analyzeSecurity(ctx);
    expect(sec.findings.map((f) => f.id)).toEqual(['security.eval:src/a.ts']);
    expect(sec.findings[0].line).toBe(4);
    expect((await analyzeTests(ctx)).disabled).toEqual([]);
  });
});

// ───────────────────────────── relecture croisée (lot core) ─────────────────────────────

// Jetons factices assemblés à l'exécution : rien qui ressemble à un vrai secret dans le dépôt.
const AWS_A = ['AKIA', 'Z7Q2XW4LMNBVCXSD'].join('');
const AWS_B = ['AKIA', 'Z7Q2XW4LMNBVCXSE'].join('');
const AWS_C = ['AKIA', 'Z7Q2XW4LMNBVCXSF'].join('');
const STRIPE_CTX = ['sk', 'live', '51HxQabcdefghijklmnop'].join('_');
const STRIPE_ADD = ['sk', 'live', '51HxQqrstuvwxyzABCDEF'].join('_');
const filler = (n: number, prefix = 'export const v') => Array.from({ length: n }, (_, i) => `${prefix}${i} = ${i};`).join('\n') + '\n';
const added = (f: FileChange | undefined) => (f?.hunks ?? []).flatMap((h) => h.lines.filter((l) => l.type === 'add').map((l) => l.text));

describe('troncature après analyse (core#0)', () => {
  it('analyse les lignes au-delà des limites, ne tronque que report.files', async () => {
    const config = '.diffboard/config.yml';
    const limits = 'limits:\n  maxDiffLinesPerFile: 40\n  maxDiffLines: 50\n';
    const { report, ctx } = await makeReport(
      { [config]: limits, 'README.md': '# x\n' },
      {
        'src/a.ts': filler(60) + `export const k = "${AWS_A}";\n`,
        'src/b.ts': filler(20) + `export const k = "${AWS_B}";\n`,
        'src/c.ts': `export const k = "${AWS_C}";\n`,
        'test/big.test.ts': "import { it } from 'vitest';\n" + filler(30, 'const c') + "it.only('focus', () => {});\n",
      },
    );
    const ids = report.security.findings.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(['security.aws-key:src/a.ts', 'security.aws-key:src/b.ts', 'security.aws-key:src/c.ts']));
    expect(report.tests.disabled.map((d) => d.file)).toContain('test/big.test.ts');
    expect(report.tests.findings.map((f) => f.id)).toContain('tests.focused:test/big.test.ts');

    const files = Object.fromEntries(report.files.map((f) => [f.path, f]));
    const lines = (p: string) => files[p].hunks.reduce((n, h) => n + h.lines.length, 0);
    expect([lines('src/a.ts'), lines('src/b.ts'), lines('src/c.ts'), lines('test/big.test.ts')]).toEqual([40, 10, 0, 0]);
    expect(['src/a.ts', 'src/b.ts', 'src/c.ts', 'test/big.test.ts'].map((p) => files[p].truncated)).toEqual([true, true, true, true]);
    // Le contexte d'analyse garde les hunks complets.
    expect(added(ctx.fileByPath.get('src/a.ts'))).toHaveLength(61);
    expect(ctx.fileByPath.get('src/a.ts')!.truncated).toBeUndefined();
  });
});

describe('secrets masqués dans report.files (analyzers-b#0)', () => {
  it('masque les secrets des lignes et des en-têtes de hunk, et les valeurs des .env', async () => {
    const conf = (x: number) => `export const API_KEY = "${STRIPE_CTX}";\n` + '  // ligne\n'.repeat(10) + `export const x = ${x};\n`;
    const { report, ctx } = await makeReport(
      { 'src/conf.ts': conf(1), '.env.example': 'PORT=\n' },
      {
        'src/conf.ts': conf(2),
        'src/a.ts': `export const stripe = "${STRIPE_ADD}";\nconst db = "postgres://admin:hunter2realpass@db.example.com/app";\n`,
        '.env': 'DB_PASSWORD=MyRealProdPass123\n# commentaire\nEMPTY=\nexport API_TOKEN = abc def\n',
        '.env.example': 'PORT=3000\n',
      },
    );
    const json = JSON.stringify(report.files);
    for (const secret of [STRIPE_CTX, STRIPE_ADD, 'hunter2realpass', 'MyRealProdPass123', 'abc def']) expect(json).not.toContain(secret);
    const files = Object.fromEntries(report.files.map((f) => [f.path, f]));
    expect(added(files['.env'])).toEqual(['DB_PASSWORD=****', '# commentaire', 'EMPTY=', 'export API_TOKEN = ****']);
    expect(added(files['.env.example'])).toEqual(['PORT=3000']); // modèle : valeurs gardées
    expect(files['src/conf.ts'].hunks[0].header).toBe('export const API_KEY = "sk_l****";');
    expect(added(files['src/a.ts'])[0]).toBe('export const stripe = "sk_l****";');
    // L'analyse, elle, voit le texte brut.
    expect(report.security.findings.map((f) => f.id)).toContain('security.stripe-key:src/a.ts');
    expect(added(ctx.fileByPath.get('src/a.ts'))[0]).toContain(STRIPE_ADD);
  });
});

describe('formatage pur et indentation significative (core#1)', () => {
  it('ne classe pas « formatage » un changement d’indentation Python ou YAML', () => {
    const ctx = makeContext(
      {
        'app/auth.py': 'def check(user):\n    if user.is_admin:\n        grant(user)\n    audit(user)\n    return True\n',
        'deploy.yml': 'jobs:\n  build:\n    runs-on: ubuntu\npermissions:\n  contents: write\n',
        'src/fmt.ts': 'export const x = 1;\n',
      },
      {
        'app/auth.py': 'def check(user):\n    if user.is_admin:\n        grant(user)\n        audit(user)\n        return True\n',
        'deploy.yml': 'jobs:\n  build:\n    runs-on: ubuntu\n    permissions:\n      contents: write\n',
        'src/fmt.ts': 'export const x  =  1;\n',
      },
    );
    const byPath = Object.fromEntries(ctx.files.map((f) => [f.path, f]));
    for (const p of ['app/auth.py', 'deploy.yml']) {
      expect(byPath[p].whitespaceOnly).toBe(false);
      expect(byPath[p].skippable).toBeUndefined();
    }
    expect(byPath['src/fmt.ts'].whitespaceOnly).toBe(true);
  });
});

describe('fichiers générés (core#2)', () => {
  const classify = createClassifier({ packageRoots: ['packages/ui'] });
  it.each([
    ['src/commands/build/run.ts', 'source'],
    ['packages/next/src/build/index.ts', 'source'],
    ['cli/command/image/build/context.go', 'source'],
    ['src/out/report.ts', 'source'],
    ['src/gen/api.ts', 'source'],
    ['dist/index.js', 'generated'],
    ['build/app.js', 'generated'],
    ['packages/ui/dist/index.js', 'generated'],
    ['packages/ui/out/x.js', 'generated'],
    ['src/__generated__/schema.ts', 'generated'],
  ])('%s → %s', (p, kind) => expect(classify(p)).toBe(kind));

  it.each([
    ['// IDs are auto-generated by the database\nexport const x = 1;\n', 'source'],
    ['export const banner = "DO NOT EDIT";\n', 'source'],
    ['// Code generated by protoc-gen-go. DO NOT EDIT.\nexport const x = 1;\n', 'generated'],
    ['/**\n * @generated\n */\nexport const x = 1;\n', 'generated'],
    ['# This file is generated, DO NOT EDIT\nexport const x = 1;\n', 'generated'],
  ])('marqueur %j → %s', (head, kind) => expect(classify('src/x.ts', head)).toBe(kind));

  it('reconnaît le dist/ d’un paquet du dépôt, pas un dossier build/ du code', () => {
    const ctx = makeContext(
      { 'packages/ui/package.json': '{"name":"ui"}\n' },
      { 'packages/ui/dist/index.js': 'export const a = 1;\n', 'src/commands/build/run.ts': 'export const run = 1;\n' },
    );
    expect(ctx.fileByPath.get('packages/ui/dist/index.js')!.kind).toBe('generated');
    expect(ctx.fileByPath.get('src/commands/build/run.ts')!.kind).toBe('source');
    // Graphe d'imports : le dossier build/ du code y figure, le dist/ du paquet non.
    expect(ctx.graph.head.deps.has('src/commands/build/run.ts')).toBe(true);
    expect(ctx.graph.head.deps.has('packages/ui/dist/index.js')).toBe(false);
  });

  it('la cartographie détectée garde un dossier build/ du code, pas le dist/ racine', () => {
    const map = detectMap(['package.json', 'src/build/a.ts', 'src/api/b.ts', 'src/index.ts', 'dist/index.js'], () => undefined);
    expect(map.modules.map((m) => m.paths[0])).toEqual(['*', 'src/**', 'src/api/**', 'src/build/**']);
    expect(createModuleResolver(map)('src/build/a.ts')).toBe('src-build');
  });
});

describe('changement de type fichier ↔ lien (core#3)', () => {
  it('associe chaque fichier à son propre bloc de patch', () => {
    const { root } = makeRepo(
      { 'link.txt': 'texte\n', 'b.txt': 'b\n', 'src/a.ts': 'export const a = 1;\n', 'src/z.ts': 'export const z = 1;\n' },
      { 'src/a.ts': 'export const a = 2;\n', 'src/z.ts': 'export const z = 2;\n' },
    );
    rmSync(path.join(root, 'link.txt'));
    symlinkSync('b.txt', path.join(root, 'link.txt'));
    gitIn(root, 'add', '-A');
    gitIn(root, 'commit', '-q', '-m', 'lien');
    const ctx = buildContext({ root, base: 'main', head: 'feature' });
    expect(added(ctx.fileByPath.get('src/a.ts'))).toEqual(['export const a = 2;']);
    expect(added(ctx.fileByPath.get('src/z.ts'))).toEqual(['export const z = 2;']);
    expect(ctx.fileByPath.get('link.txt')).toMatchObject({ additions: 1, deletions: 1 });
    expect(added(ctx.fileByPath.get('link.txt'))).toEqual(['b.txt']);
  });
});

describe('URL du dépôt (core#4)', () => {
  it.each([
    ['https://gitlab-ci-token:glcbt-SECRETTOKEN123@gitlab.com/group/project.git', 'group/project', 'https://gitlab.com/group/project'],
    ['https://x-access-token:p@ss@github.com/org/repo', 'org/repo', 'https://github.com/org/repo'],
    ['git@github.com:org/repo.git', 'org/repo', 'https://github.com/org/repo'],
    ['ssh://git@github.com/org/repo.git', 'org/repo', 'https://github.com/org/repo'],
  ])('%s', (remote, name, url) => {
    const { root } = makeRepo({ 'a.txt': 'a\n' }, {});
    gitIn(root, 'remote', 'add', 'origin', remote);
    const repo = repoName(root);
    expect(repo).toEqual({ name, url });
    expect(JSON.stringify(repo)).not.toMatch(/SECRET|p@ss|git@/);
  });
});

describe('alias tsconfig d’un monorepo (core#6)', () => {
  it('applique les alias et baseUrl du tsconfig le plus proche', () => {
    const tsconfig = '{ "compilerOptions": { "baseUrl": "src", "paths": { "@/*": ["*"] } } }';
    const files: Record<string, string> = {
      'apps/admin/tsconfig.json': tsconfig,
      'apps/admin/src/lib/db.ts': '',
      'apps/web/tsconfig.json': tsconfig,
      'apps/web/src/lib/db.ts': '',
      'apps/web/src/app/page.tsx': "import { db } from '@/lib/db';\nimport { other } from 'lib/db';\n",
    };
    const env = createResolverEnv(Object.keys(files).sort(), (p) => files[p]);
    expect([...fileDeps(env, 'apps/web/src/app/page.tsx', files['apps/web/src/app/page.tsx'])]).toEqual(['apps/web/src/lib/db.ts']);
  });
});

describe('upsertComment (core#7)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const run = async (comments: unknown[]) => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: { method: string }) => {
      calls.push(`${init.method} ${url}`);
      return { ok: true, json: async () => (init.method === 'GET' ? comments : { html_url: 'https://github.com/x' }), text: async () => '' };
    });
    await upsertComment({ token: 't', repo: 'o/r', pr: 1, body: `${COMMENT_MARKER}\nsynthèse`, apiUrl: 'https://api' });
    return calls.filter((c) => !c.startsWith('GET'));
  };
  it('ne met à jour que le commentaire d’un bot qui commence par le marqueur', async () => {
    const outsider = { id: 111, user: { login: 'random-outsider', type: 'User' }, body: `${COMMENT_MARKER}\nfaux` };
    const quoted = { id: 112, user: { login: 'other[bot]', type: 'Bot' }, body: `> cité : ${COMMENT_MARKER}` };
    const ours = { id: 222, user: { login: 'github-actions[bot]', type: 'Bot' }, body: `${COMMENT_MARKER}\nancienne synthèse` };
    expect(await run([outsider, quoted, ours])).toEqual(['PATCH https://api/repos/o/r/issues/comments/222']);
    expect(await run([outsider, quoted])).toEqual(['POST https://api/repos/o/r/issues/1/comments']);
  });
});

describe('globs des modules détectés (core#8)', () => {
  it('picomatch accepte l’échappement des dossiers (groupe) et [param]', () => {
    expect(picomatch(`${escapeGlob('app/(groupe)')}/**`)('app/(groupe)/page.tsx')).toBe(true);
    expect(picomatch(`${escapeGlob('app/(groupe)')}/**`)('app/groupe/page.tsx')).toBe(false);
    expect(picomatch(`${escapeGlob('app/[param]')}/**`)('app/[param]/x/page.tsx')).toBe(true);
    expect(picomatch(`${escapeGlob('app/[param]')}/**`)('app/p/page.tsx')).toBe(false);
    expect(escapeGlob('app/(a)/[b]/{c}/@m')).toBe('app/\\(a\\)/\\[b\\]/\\{c\\}/\\@m');
  });

  it('les modules app/(groupe) et app/[param] couvrent leurs fichiers', () => {
    const paths = [
      'app/(marketing)/page.tsx', 'app/(marketing)/about/page.tsx', 'app/(marketing)/pricing/page.tsx',
      'app/[locale]/page.tsx', 'app/[locale]/settings/page.tsx', 'app/[locale]/profile/page.tsx',
      'app/layout.tsx', 'package.json',
    ];
    const map = detectMap(paths, () => undefined);
    const moduleOf = createModuleResolver(map);
    expect(moduleOf('app/(marketing)/about/page.tsx')).toBe('app-marketing');
    expect(moduleOf('app/[locale]/settings/page.tsx')).toBe('app-locale');
    expect(moduleOf('app/layout.tsx')).toBe('app');
    // Un chemin littéral écrit à la main (sans joker) est lui aussi échappé.
    const manual = createModuleResolver({ ...map, modules: [{ id: 'mkt', name: 'Mkt', paths: ['app/(marketing)'] }] });
    expect(manual('app/(marketing)/page.tsx')).toBe('mkt');
    expect(manual('app/marketing/page.tsx')).not.toBe('mkt');
  });
});

describe('tri indépendant de la locale (core#9)', () => {
  it('ordonne guide et cartographie par unités de code', async () => {
    const same = 'export const v = 1;\n';
    const { report } = await makeReport({ 'README.md': '# x\n' }, { 'src/ab.ts': same, 'src/B.ts': same, 'src/aa.ts': same });
    expect(report.guide.map((g) => g.path)).toEqual(['src/B.ts', 'src/aa.ts', 'src/ab.ts']);
    const map = detectMap(['aa/x.ts', 'ab/x.ts', 'B/x.ts'], () => undefined);
    expect(map.modules.map((m) => m.paths[0])).toEqual(['B/**', 'aa/**', 'ab/**']);
  });
});

describe('guide : exports retirés', () => {
  const importer = (names: string, body: string) => `import { ${names} } from './graph';\n${body}\n`;
  const reasons = async (base: Record<string, string>, head: Record<string, string | null>) => {
    const { report } = await makeReport(base, head);
    return report.guide.find((g) => g.path === 'src/graph.ts')!;
  };
  const base = {
    'src/graph.ts': 'export function Graph() {}\nexport function Cloud() {}\nexport function cloudPath() {}\n',
    'src/overview.ts': importer('Graph, Cloud, cloudPath', 'Graph(); Cloud(); cloudPath();'),
  };

  it('ne dit pas « encore importé » quand les importeurs ne mentionnent plus les exports retirés', async () => {
    const item = await reasons(base, { 'src/graph.ts': 'export function Graph() {}\n', 'src/overview.ts': importer('Graph', 'Graph();') });
    expect(item.reasons.join('\n')).not.toMatch(/encore importé/);
    expect(item.group).toBe('core');
  });

  it('ne compte que les exports retirés encore utilisés', async () => {
    const item = await reasons(base, { 'src/graph.ts': 'export function Graph() {}\n', 'src/overview.ts': importer('Graph, Cloud', 'Graph(); Cloud();') });
    expect(item.reasons).toContain('1 export retiré encore importé');
    expect(item.group).toBe('contracts');
  });

  it('signale un fichier supprimé encore importé, pas un fichier supprimé devenu inutile', async () => {
    const kept = await reasons(base, { 'src/graph.ts': null });
    expect(kept.reasons).toContain('Supprimé mais encore importé');
    expect(kept.group).toBe('contracts');
    const gone = await reasons(base, { 'src/graph.ts': null, 'src/overview.ts': 'export {};\n' });
    expect(gone.reasons.join('\n')).not.toMatch(/encore importé/);
    expect(gone.group).toBe('core');
  });
});

describe('renderHtml (core#10)', () => {
  const template = '<html><head><title>DiffBoard</title></head><body><script id="diffboard-data" type="application/json">__DIFFBOARD_DATA__</script></body></html>';
  it('injecte les données dans leur balise même si le titre contient le marqueur', () => {
    const report = { pr: { title: "Fix __DIFFBOARD_DATA__ parsing $& $' <b>" }, head: {}, repo: { name: 'x' } } as unknown as Report;
    const html = renderHtml(report, template);
    expect(html).toContain("<title>Fix __DIFFBOARD_DATA__ parsing $&amp; $' &lt;b&gt; · DiffBoard</title>");
    const data = html.match(/<script id="diffboard-data" type="application\/json">([\s\S]*?)<\/script>/)![1];
    expect(JSON.parse(data)).toEqual(report);
  });
});

describe('renderMarkdown', () => {
  it('rapport hébergé : liens profonds vers chaque spectre ; artefact : pas de liens profonds vers la page de l’exécution', async () => {
    const { report } = await makeReport({ 'src/a.ts': 'export const a = 1;\n' }, { 'src/a.ts': 'export const a = 2;\n' });
    const hosted = renderMarkdown(report, 'https://acme.github.io/app/diffboard/pr-1/');
    expect(hosted).toContain('[**→ Ouvrir le rapport interactif**](https://acme.github.io/app/diffboard/pr-1/)');
    expect(hosted).toContain('(https://acme.github.io/app/diffboard/pr-1/#/architecture)');
    const run = renderMarkdown(report, 'https://github.com/acme/app/actions/runs/123');
    expect(run).toContain('[**→ Rapport interactif**](https://github.com/acme/app/actions/runs/123) : artefact');
    expect(run).not.toContain('#/');
  });
});

describe('diff.suppressBlankEmpty (core#11)', () => {
  it('garde les bons numéros de ligne malgré la config git locale', () => {
    const { root } = makeRepo(
      { 'src/a.ts': 'const a = 1;\n\nconst b = 2;\n\nconst c = 3;\n' },
      { 'src/a.ts': 'const a = 1;\n\nconst b = 2;\n\nconst x = 0;\nconst c = 3;\n' },
    );
    gitIn(root, 'config', 'diff.suppressBlankEmpty', 'true');
    const ctx = buildContext({ root, base: 'main', head: 'feature' });
    const line = ctx.files[0].hunks[0].lines.find((l) => l.type === 'add');
    expect(line).toMatchObject({ text: 'const x = 0;', newLine: 5 });
  });
});

describe('cohabitation Claude Code & Antigravity', () => {
  it('classe .claude, .agents et skills dans la couche docs', () => {
    expect(guessLayer('.claude/skills')).toBe('docs');
    expect(guessLayer('.agents')).toBe('docs');
    expect(guessLayer('skills/diffboard-map')).toBe('docs');
  });

  it('mergeAgentsSkillsConfig crée et fusionne .agents/skills.json sans écraser l’existant', () => {
    const created = mergeAgentsSkillsConfig(undefined);
    expect(created.changed).toBe(true);
    expect(JSON.parse(created.text)).toEqual({ entries: [{ path: '.claude/skills' }] });

    const idempotent = mergeAgentsSkillsConfig(created.text);
    expect(idempotent.changed).toBe(false);

    const existing = JSON.stringify({ entries: [{ path: 'tools/skills' }] });
    const merged = mergeAgentsSkillsConfig(existing);
    expect(merged.changed).toBe(true);
    expect(JSON.parse(merged.text)).toEqual({ entries: [{ path: 'tools/skills' }, { path: '.claude/skills' }] });

    const filtered = JSON.stringify({ entries: [{ path: './.claude/skills/', include_only: ['other'] }] });
    const expanded = mergeAgentsSkillsConfig(filtered);
    expect(expanded.changed).toBe(true);
    expect(JSON.parse(expanded.text)).toEqual({ entries: [{ path: './.claude/skills/', include_only: ['other', 'diffboard-map'] }] });

    const malformed = '{ non-json';
    expect(mergeAgentsSkillsConfig(malformed)).toEqual({ text: malformed, changed: false });
    expect(mergeAgentsSkillsConfig(malformed, true).changed).toBe(true);
  });
});
