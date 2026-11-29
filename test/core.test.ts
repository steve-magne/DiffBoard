import { afterAll, describe, expect, it } from 'vitest';
import { createClassifier, parseGitattributes } from '../src/classify.js';
import { parsePatch } from '../src/diff.js';
import { createResolverEnv, fileDeps } from '../src/graph/imports.js';
import { diffSymbols } from '../src/graph/symbols.js';
import { detectMap } from '../src/map/detect.js';
import { createModuleResolver } from '../src/map/project.js';
import { cleanup, makeContext, makeReport } from './helpers.js';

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
  const classify = createClassifier(parseGitattributes('src/gen/** linguist-generated=true'));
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
