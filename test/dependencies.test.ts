import { afterAll, describe, expect, it } from 'vitest';
import { analyzeDependencies } from '../src/analyzers/dependencies.js';
import { diffLockPackages, readLockPackages } from '../src/analyzers/deps/lockfiles.js';
import { declaredDeps, manifestKind } from '../src/analyzers/deps/manifests.js';
import { compareVersions, isPrerelease, isZeroMajorBreak, unpinnedReason } from '../src/analyzers/deps/versions.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
const pkg = (deps: Record<string, string>, dev: Record<string, string> = {}, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name: 'app', version: '1.0.0', dependencies: deps, devDependencies: dev, ...extra }, null, 2) + '\n';

/** Dépendances lues par le parseur du manifeste : `nom@version[ dev]`. */
function read(path: string, text: string): string[] {
  const kind = manifestKind(path, text);
  if (!kind) return [];
  return [...declaredDeps(kind, text).values()].map((d) => `${d.name}@${d.version}${d.dev ? ' dev' : ''}`).sort();
}

const npmLock = (packages: [string, string][]) =>
  JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, ...Object.fromEntries(packages.map(([n, v]) => [`node_modules/${n}`, { version: v }])) } }, null, 2) + '\n';

// ───────────────────────────── Versions ─────────────────────────────

describe('versions', () => {
  it.each([
    ['12.18.0', '14.25.0', 'upgraded', 'major'],
    ['^3.22.4', '^3.22.5', 'upgraded', 'patch'],
    ['~1.2.0', '>=1.3.0', 'upgraded', 'minor'],
    ['2.0.0', '1.9.9', 'downgraded', 'major'],
    ['1.0.0', '1.1.0-beta.1', 'upgraded', 'minor'],
    ['==2.31.0', '>=2.32,<3', 'upgraded', 'minor'],
    ['v1.9.0', 'v1.10.0', 'upgraded', 'minor'],
    ['^1.2.3', '~1.2.3', 'changed', undefined],
    ['1.0.0', 'latest', 'changed', 'unknown'],
    // Action épinglée par SHA puis par tag : `semver.coerce` lirait 5.0.0 dans le SHA (fausse rétrogradation).
    ['5afcf98fcd03f1c2f92c3c83f58ae24323cc57fd', 'v2.0.0', 'changed', 'unknown'],
    ['c18668a', 'v10.3.2', 'changed', 'unknown'],
  ])('%s → %s', (from, to, kind, bump) => {
    expect(compareVersions(from, to)).toEqual(bump === undefined ? { kind } : { kind, bump });
  });

  it('reconnaît les pré-versions et les ruptures 0.x', () => {
    expect(isPrerelease('2.0.0-rc.1')).toBe(true);
    expect(isPrerelease('==1.0rc1')).toBe(true);
    expect(isPrerelease('3.1.0-SNAPSHOT')).toBe(true);
    expect(isPrerelease('^1.2.3')).toBe(false);
    // Pseudo-version Go : commit sans tag, pas une pré-publication.
    expect(isPrerelease('v0.0.0-20180306012644-bacd9c7ef1dd')).toBe(false);
    expect(isPrerelease('v1.2.4-0.20230101120000-abcdef123456')).toBe(false);
    expect(isPrerelease('v1.3.0-rc.1')).toBe(true);
    expect(isZeroMajorBreak('^0.3.1', '^0.4.0')).toBe(true);
    expect(isZeroMajorBreak('0.3.1', '0.3.2')).toBe(false);
  });

  it('signale les versions non reproductibles', () => {
    expect(unpinnedReason('latest', 'npm')).toBe('version non figée (« latest »)');
    expect(unpinnedReason('*', 'pip')).toBe('version non figée (« * »)');
    expect(unpinnedReason('git+https://github.com/a/b.git', 'npm')).toBe('installée depuis un dépôt git');
    expect(unpinnedReason('file:../lib', 'npm')).toBe('installée depuis un chemin local (file:)');
    expect(unpinnedReason('user/repo#main', 'npm')).toBe('installée depuis GitHub');
    expect(unpinnedReason('next', 'npm')).toContain('étiquette de distribution');
    expect(unpinnedReason('1.+', 'gradle')).toContain('version dynamique');
    expect(unpinnedReason('^1.2.3', 'npm')).toBeUndefined();
    expect(unpinnedReason('workspace:*', 'npm')).toBeUndefined();
  });
});

// ───────────────────────────── Manifestes ─────────────────────────────

describe('manifestes', () => {
  it('npm et composer : sections de production et de dev', () => {
    expect(read('package.json', pkg({ react: '^18.3.1' }, { vitest: '1.6.0' }, { peerDependencies: { 'react-dom': '>=18' }, optionalDependencies: { fsevents: '2.3.3' } }))).toEqual([
      'fsevents@2.3.3',
      'react-dom@>=18',
      'react@^18.3.1',
      'vitest@1.6.0 dev',
    ]);
    expect(read('composer.json', JSON.stringify({ require: { 'laravel/framework': '^11.0' }, 'require-dev': { 'phpunit/phpunit': '^11' } }))).toEqual([
      'laravel/framework@^11.0',
      'phpunit/phpunit@^11 dev',
    ]);
  });

  it('Python : requirements, pyproject (PEP 621, groupes, Poetry) et Pipfile', () => {
    expect(read('requirements-dev.txt', lines('# outils', 'pytest==8.2.0  # tests', 'Django_REST.framework>=3.15 ; python_version > "3.8"', '-r base.txt', 'requests[socks] \\', '  >=2.31', '-e git+https://github.com/a/b.git#egg=mylib'))).toEqual([
      'django-rest-framework@>=3.15 dev',
      'mylib@git+https://github.com/a/b.git#egg=mylib dev',
      'pytest@==8.2.0 dev',
      'requests@>=2.31 dev',
    ]);
    const pep621 = lines(
      '[project]',
      'name = "app"',
      'dependencies = [',
      '  "fastapi>=0.110",',
      '  "pydantic[email]~=2.7",',
      ']',
      '[project.optional-dependencies]',
      'test = ["pytest>=8"]',
      '[dependency-groups]',
      'lint = ["ruff==0.4.0"]',
    );
    expect(read('pyproject.toml', pep621)).toEqual(['fastapi@>=0.110', 'pydantic@~=2.7', 'pytest@>=8 dev', 'ruff@==0.4.0 dev']);
    const poetry = lines(
      '[tool.poetry.dependencies]',
      'python = "^3.11"',
      'httpx = "^0.27"',
      'mylib = { git = "https://github.com/a/mylib.git", tag = "v1" }',
      '[tool.poetry.group.dev.dependencies]',
      'black = "^24.4"',
    );
    expect(manifestKind('pyproject.toml', poetry)?.ecosystem).toBe('poetry');
    expect(read('pyproject.toml', poetry)).toEqual(['black@^24.4 dev', 'httpx@^0.27', 'mylib@git+https://github.com/a/mylib.git@v1']);
    expect(read('Pipfile', lines('[packages]', 'flask = "==3.0.3"', '[dev-packages]', 'pytest = "*"'))).toEqual(['flask@==3.0.3', 'pytest@* dev']);
  });

  it('Go, Rust, Maven, Gradle, NuGet, Bundler', () => {
    expect(read('go.mod', lines('module x', 'go 1.22', 'require github.com/gin-gonic/gin v1.10.0', 'require (', '  golang.org/x/text v0.14.0 // indirect', ')'))).toEqual([
      'github.com/gin-gonic/gin@v1.10.0',
      'golang.org/x/text@v0.14.0',
    ]);
    expect(read('Cargo.toml', lines('[dependencies]', 'serde = { version = "1.0", features = ["derive"] }', 'tokio = "1"', '[dev-dependencies]', 'insta = "1.39"', '[dependencies.rand]', 'version = "0.8"'))).toEqual([
      'insta@1.39 dev',
      'rand@0.8',
      'serde@1.0',
      'tokio@1',
    ]);
    const pom = lines(
      '<project>',
      '  <properties><spring.version>6.1.8</spring.version></properties>',
      '  <dependencies>',
      '    <!-- <dependency><groupId>old</groupId><artifactId>gone</artifactId></dependency> -->',
      '    <dependency><groupId>org.springframework</groupId><artifactId>spring-core</artifactId><version>${spring.version}</version></dependency>',
      '    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>',
      '  </dependencies>',
      '</project>',
    );
    expect(read('pom.xml', pom)).toEqual(['junit:junit@4.13.2 dev', 'org.springframework:spring-core@6.1.8']);
    expect(read('app/build.gradle.kts', lines('dependencies {', '  implementation("com.squareup.okhttp3:okhttp:4.12.0")', "  testImplementation 'junit:junit:4.13.2'", '}'))).toEqual([
      'com.squareup.okhttp3:okhttp@4.12.0',
      'junit:junit@4.13.2 dev',
    ]);
    expect(read('src/App.csproj', '<Project><ItemGroup><PackageReference Include="Serilog" Version="3.1.1" /><PackageReference Include="coverlet.collector" Version="6.0.0"><PrivateAssets>all</PrivateAssets></PackageReference></ItemGroup></Project>')).toEqual([
      'Serilog@3.1.1',
      'coverlet.collector@6.0.0 dev',
    ]);
    expect(read('Gemfile', lines("source 'https://rubygems.org'", "gem 'rails', '~> 7.1.0'", 'group :development, :test do', "  gem 'rspec-rails'", 'end', "gem 'mylib', github: 'acme/mylib'"))).toEqual([
      'mylib@git+https://github.com/acme/mylib',
      'rails@~> 7.1.0',
      'rspec-rails@ dev',
    ]);
  });

  it('Cargo : clés pointées (`serde.workspace = true`, `anyhow.version = "1"`)', () => {
    expect(read('crates/x/Cargo.toml', lines('[dependencies]', 'serde.workspace = true', 'anyhow.version = "1.0"', 'anyhow.features = ["backtrace"]', '"zope.x" = "2"'))).toEqual([
      'anyhow@1.0',
      'serde@workspace:',
      'zope.x@2',
    ]);
  });

  it('actions GitHub et contenus invalides', () => {
    expect(read('.github/workflows/ci.yml', lines('jobs:', '  t:', '    steps:', '      - uses: actions/checkout@v4', "      - uses: 'actions/setup-node@0a44ba7841725637a19e28fa30b79a866c81b0a6' # v4", '      - uses: ./local-action'))).toEqual([
      'actions/checkout@v4 dev',
      'actions/setup-node@0a44ba7841725637a19e28fa30b79a866c81b0a6 dev',
    ]);
    expect(read('package.json', '{ "dependencies": ')).toEqual([]);
    expect(read('pom.xml', '<project><dependency>')).toEqual([]);
    expect(manifestKind('node_modules/x/package.json')).toBeUndefined();
    expect(manifestKind('src/index.ts')).toBeUndefined();
  });
});

// ───────────────────────────── Lockfiles ─────────────────────────────

describe('lockfiles', () => {
  it('npm v3 : versions comparées par chemin node_modules', () => {
    const a = readLockPackages('package-lock.json', npmLock([['a', '1.0.0'], ['b', '1.0.0'], ['c', '1.0.0']]));
    const b = readLockPackages('package-lock.json', npmLock([['a', '1.0.0'], ['b', '2.0.0'], ['d', '1.0.0']]));
    expect(diffLockPackages(a, b)).toEqual({ added: 1, removed: 1, updated: 1 });
  });

  it('yarn.lock et pnpm-lock.yaml : en-têtes de paquets', () => {
    const yarn = (v: string) => lines('# yarn lockfile v1', '', '"@babel/core@^7.0.0", "@babel/core@^7.1.0":', `  version "${v}"`, '', 'lodash@^4.17.0:', '  version "4.17.21"');
    expect(diffLockPackages(readLockPackages('yarn.lock', yarn('7.1.0')), readLockPackages('yarn.lock', yarn('7.2.0')))).toEqual({ added: 0, removed: 0, updated: 1 });
    const pnpm = (extra: string) => lines("lockfileVersion: '9.0'", 'packages:', '  lodash@4.17.21:', '    resolution: {integrity: x}', extra, 'snapshots:', '  lodash@4.17.21: {}');
    expect(diffLockPackages(readLockPackages('pnpm-lock.yaml', pnpm('')), readLockPackages('pnpm-lock.yaml', pnpm("  '@types/node@20.12.0':\n    resolution: {integrity: y}")))).toEqual({ added: 1, removed: 0, updated: 0 });
  });

  it('lockfile illisible : pas d’estimation, pas d’erreur', () => {
    expect(readLockPackages('package-lock.json', '<<<<<<< HEAD')).toBeUndefined();
    expect(readLockPackages('unknown.lock', 'x')).toBeUndefined();
  });
});

// ───────────────────────────── analyzeDependencies (dépôts réels) ─────────────────────────────

const ids = (r: Awaited<ReturnType<typeof analyzeDependencies>>) => r.findings.map((f) => `${f.severity} ${f.id}`).sort();

describe('analyzeDependencies', () => {
  it('PR type : majeure, retrait, ajout, dev et lockfile régénéré', async () => {
    const ctx = makeContext(
      {
        'package.json': pkg({ stripe: '12.18.0', zod: '3.22.4', moment: '2.29.4' }, { jest: '29.7.0' }),
        'package-lock.json': npmLock([['stripe', '12.18.0'], ['zod', '3.22.4'], ['moment', '2.29.4'], ['jest', '29.7.0']]),
        'src/pay.ts': "import Stripe from 'stripe';\nexport const s = new Stripe('x');\n",
      },
      {
        'package.json': pkg({ stripe: '14.25.0', zod: '3.22.5', dayjs: '1.11.11' }, { vitest: '1.6.0' }),
        'package-lock.json': npmLock([['stripe', '14.25.0'], ['zod', '3.22.5'], ['dayjs', '1.11.11'], ['vitest', '1.6.0']]),
      },
    );
    const r = await analyzeDependencies(ctx);
    expect(r.manifests).toHaveLength(1);
    expect(r.manifests[0]).toMatchObject({ file: 'package.json', ecosystem: 'npm', status: 'modified' });
    // Ordre : majeures d'abord, puis retraits, ajouts, mineures/correctifs ; la prod avant le dev.
    expect(r.manifests[0].changes.map((c) => `${c.name} ${c.kind} ${c.bump ?? ''} ${c.dev ? 'dev' : 'prod'}`.replace(/\s+/g, ' '))).toEqual([
      'stripe upgraded major prod',
      'moment removed prod',
      'jest removed dev',
      'dayjs added prod',
      'vitest added dev',
      'zod upgraded patch prod',
    ]);
    expect(r.manifests[0].changes[0]).toMatchObject({ from: '12.18.0', to: '14.25.0', section: 'dependencies', line: 5 });
    expect(r.lockfiles).toEqual([{ file: 'package-lock.json', additions: expect.any(Number), deletions: expect.any(Number), packagesChanged: 6, packagesAdded: 2, packagesRemoved: 2, packagesUpdated: 2 }]);
    expect(ids(r)).toEqual(['info dependencies.new-prod:package.json', 'warning dependencies.major:package.json:stripe']);
    expect(r.findings.find((f) => f.id.includes('major'))?.detail).toContain('Importée par 1 fichier : src/pay.ts');
  });

  it('dépendance retirée encore importée, manifeste sans lockfile à jour, versions risquées', async () => {
    const ctx = makeContext(
      {
        'package.json': pkg({ moment: '2.29.4', lodash: '4.17.21', react: '18.3.1', left: '1.0.0' }, { '@types/moment': '2.0.0' }),
        'package-lock.json': npmLock([['moment', '2.29.4']]),
        'src/date.ts': "import moment from 'moment';\nimport { pick } from 'lodash/fp';\nexport const now = () => moment();\n",
      },
      {
        'package.json': pkg({ react: '19.0.0-rc.1', left: '0.9.0', chalk: 'latest', mylib: 'github:acme/mylib' }),
        'src/date.ts': "import moment from 'moment';\nimport { pick } from 'lodash/fp';\nexport const now = () => moment();\n// touché\n",
      },
    );
    const r = await analyzeDependencies(ctx);
    expect(ids(r)).toEqual([
      'critical dependencies.removed-used:package.json:lodash',
      'critical dependencies.removed-used:package.json:moment',
      'info dependencies.new-prod:package.json',
      'warning dependencies.downgrade:package.json:left',
      'warning dependencies.lock-stale:package.json',
      'warning dependencies.major:package.json:react',
      'warning dependencies.prerelease:package.json:react',
      'warning dependencies.unpinned:package.json:chalk',
      'warning dependencies.unpinned:package.json:mylib',
    ]);
    expect(r.findings.find((f) => f.id.endsWith(':moment'))).toMatchObject({ file: 'package.json', line: 5, detail: expect.stringContaining('src/date.ts') });
    expect(r.findings.find((f) => f.id.includes('lock-stale'))?.detail).toContain('npm install');
  });

  it('bibliothèque : montée de la version de dev d’une peer dependency, passage dependencies → peerDependencies', async () => {
    const lib = (peer: Record<string, string>, dev: Record<string, string>, deps: Record<string, string>) =>
      JSON.stringify({ name: 'lib', version: '1.0.0', peerDependencies: peer, devDependencies: dev, dependencies: deps }, null, 2) + '\n';
    const ctx = makeContext(
      {
        'lib/package.json': lib({ react: '>=17' }, { react: '^18.2.0' }, { lodash: '^4.17.21' }),
        'lib/package-lock.json': npmLock([['react', '18.2.0'], ['lodash', '4.17.21']]),
        'lib/src/index.ts': "import React from 'react';\nimport { pick } from 'lodash';\n",
      },
      { 'lib/package.json': lib({ react: '>=17', lodash: '^4.17.21' }, { react: '^19.0.0' }, {}) },
    );
    const r = await analyzeDependencies(ctx);
    expect(r.manifests[0].changes.map((c) => `${c.name} ${c.kind} ${c.bump ?? ''} ${c.dev ? 'dev' : 'prod'} ${c.note ?? ''}`.trim())).toEqual([
      'react upgraded major dev',
      'lodash changed  prod dependencies → peerDependencies',
    ]);
    expect(ids(r)).toEqual(['info dependencies.major:lib/package.json:react', 'warning dependencies.lock-stale:lib/package.json']);

    // Retirée des peerDependencies mais toujours en devDependencies : encore installée, pas « retirée mais importée ».
    const dropped = await analyzeDependencies(
      makeContext({ 'lib/package.json': lib({ react: '>=17' }, { react: '^18.2.0' }, {}), 'lib/src/index.ts': "import React from 'react';\n" }, { 'lib/package.json': lib({}, { react: '^18.2.0' }, {}) }),
    );
    expect(dropped.manifests[0].changes).toMatchObject([{ name: 'react', kind: 'removed', dev: false, section: 'peerDependencies' }]);
    expect(dropped.findings).toEqual([]);
  });

  it('Cargo : dépendance héritée du workspace, ni nom faux ni « aucune contrainte »', async () => {
    const r = await analyzeDependencies(
      makeContext({ 'crates/x/Cargo.toml': lines('[package]', 'name = "x"', '[dependencies]', 'log = "0.4"') }, { 'crates/x/Cargo.toml': lines('[package]', 'name = "x"', '[dependencies]', 'log = "0.4"', 'serde.workspace = true') }),
    );
    expect(r.manifests[0].changes).toMatchObject([{ name: 'serde', to: 'workspace:', kind: 'added' }]);
    expect(ids(r)).toEqual(['info dependencies.new-prod:crates/x/Cargo.toml']);
  });

  it('trie manifestes et changements par unités de code, indépendamment de la locale', async () => {
    const r = await analyzeDependencies(makeContext({ 'a/package.json': pkg({}), 'B/package.json': pkg({}) }, { 'a/package.json': pkg({ b: '1.0.0', Z: '1.0.0' }), 'B/package.json': pkg({ x: '1.0.0' }) }));
    expect(r.manifests.map((m) => m.file)).toEqual(['B/package.json', 'a/package.json']);
    expect(r.manifests[1].changes.map((c) => c.name)).toEqual(['Z', 'b']);
  });

  it('monorepo : un retrait encore déclaré par le manifeste racine n’est pas cassant', async () => {
    const ctx = makeContext(
      {
        'package.json': pkg({ zod: '3.23.0' }),
        'packages/api/package.json': pkg({ zod: '3.23.0', express: '4.19.2' }),
        'packages/api/src/index.ts': "import { z } from 'zod';\nimport express from 'express';\n",
      },
      { 'packages/api/package.json': pkg({ express: '4.19.2' }) },
    );
    const r = await analyzeDependencies(ctx);
    expect(r.manifests.map((m) => m.file)).toEqual(['packages/api/package.json']);
    expect(r.findings).toEqual([]);
  });

  it('Python : alias de module (PyYAML → yaml) et dépendances de dev', async () => {
    const ctx = makeContext(
      { 'requirements.txt': 'PyYAML==6.0.1\nrequests==2.31.0\n', 'app/main.py': 'import yaml\nfrom requests import get\n' },
      { 'requirements.txt': 'requests==2.32.3\n', 'app/main.py': 'import yaml\nfrom requests import get\nprint(1)\n' },
    );
    const r = await analyzeDependencies(ctx);
    expect(r.manifests[0].changes.map((c) => `${c.name} ${c.kind}`)).toEqual(['pyyaml removed', 'requests upgraded']);
    expect(ids(r)).toEqual(['critical dependencies.removed-used:requirements.txt:pyyaml']);
  });

  it('actions GitHub : épinglage par SHA, et workflow inchangé côté dépendances', async () => {
    const wf = (steps: string[]) => lines('on: push', 'jobs:', '  t:', '    runs-on: ubuntu-latest', '    steps:', ...steps.map((s) => `      - uses: ${s}`));
    const ctx = makeContext(
      { '.github/workflows/ci.yml': wf(['actions/checkout@v4']), '.github/workflows/lint.yml': wf(['actions/checkout@v4']) },
      {
        '.github/workflows/ci.yml': wf(['actions/checkout@v4', 'actions/cache@v4', 'docker/login-action@0d4c9c5ea7693da7b068278f7b52bda2a190a446']),
        '.github/workflows/lint.yml': wf(['actions/checkout@v4']) + '      - run: npm run lint\n',
      },
    );
    const r = await analyzeDependencies(ctx);
    expect(r.manifests).toMatchObject([{ file: '.github/workflows/ci.yml', ecosystem: 'actions', changes: [{ name: 'actions/cache', kind: 'added' }, { name: 'docker/login-action', kind: 'added' }] }]);
    expect(ids(r)).toEqual(['info dependencies.action-unpinned:.github/workflows/ci.yml']);
    expect(r.findings[0].detail).toContain('actions/cache@v4');
    expect(r.findings[0].detail).not.toContain('docker/login-action');
  });

  it('manifeste ajouté ou supprimé, contenu invalide : aucun plantage', async () => {
    const ctx = makeContext(
      { 'go.mod': 'module x\nrequire github.com/a/b v1.0.0\n', 'Cargo.toml': '[dependencies]\nserde = "1"\n' },
      { 'go.mod': null, 'Cargo.toml': '[dependencies\nserde = ', 'tools/package.json': pkg({ tsx: '4.0.0' }) },
    );
    const r = await analyzeDependencies(ctx);
    expect(r.manifests.map((m) => `${m.file} ${m.status} ${m.changes.map((c) => `${c.name}:${c.kind}`).join(',')}`)).toEqual([
      'Cargo.toml modified serde:removed',
      'go.mod deleted github.com/a/b:removed',
      'tools/package.json added tsx:added',
    ]);
    // Un manifeste nouveau n'a pas de « nouvelles dépendances » à signaler une à une.
    expect(r.findings).toEqual([]);
  });
});
