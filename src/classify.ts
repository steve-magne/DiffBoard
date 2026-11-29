import picomatch from 'picomatch';
import type { FileKind } from './types/index.js';

const LANGUAGES: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  vue: 'vue', svelte: 'svelte', astro: 'astro',
  py: 'python', pyi: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin',
  scala: 'scala', rb: 'ruby', php: 'php', cs: 'csharp', fs: 'fsharp', swift: 'swift', m: 'objc',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', dart: 'dart', ex: 'elixir', exs: 'elixir',
  erl: 'erlang', clj: 'clojure', lua: 'lua', sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell',
  sql: 'sql', prisma: 'prisma', graphql: 'graphql', gql: 'graphql', proto: 'protobuf',
  css: 'css', scss: 'scss', sass: 'sass', less: 'less', styl: 'stylus', pcss: 'css',
  html: 'html', htm: 'html', md: 'markdown', mdx: 'markdown', json: 'json', yml: 'yaml', yaml: 'yaml',
  toml: 'toml', xml: 'xml', tf: 'terraform', hcl: 'terraform', dockerfile: 'dockerfile',
};

const CODE_LANGUAGES = new Set([
  'typescript', 'javascript', 'vue', 'svelte', 'astro', 'python', 'go', 'rust', 'java', 'kotlin', 'scala',
  'ruby', 'php', 'csharp', 'fsharp', 'swift', 'objc', 'c', 'cpp', 'dart', 'elixir', 'erlang', 'clojure',
  'lua', 'shell', 'powershell', 'html',
]);

export function languageOf(path: string): string | undefined {
  const base = path.split('/').pop()!.toLowerCase();
  if (base === 'dockerfile' || base.startsWith('dockerfile.') || base.endsWith('.dockerfile')) return 'dockerfile';
  const ext = base.includes('.') ? base.split('.').pop()! : '';
  return LANGUAGES[ext];
}

export function isCode(path: string): boolean {
  const lang = languageOf(path);
  return lang !== undefined && CODE_LANGUAGES.has(lang);
}

const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock',
  'cargo.lock', 'poetry.lock', 'pipfile.lock', 'uv.lock', 'pdm.lock', 'gemfile.lock', 'composer.lock',
  'go.sum', 'gradle.lockfile', 'packages.lock.json', 'podfile.lock', 'pubspec.lock', 'mix.lock', 'flake.lock',
]);

const GENERATED_PATH = [
  /(^|\/)(dist|build|out|\.next|coverage|vendor|node_modules|__generated__|generated|gen)\//,
  /\.min\.(js|css)$/, /\.map$/, /\.snap$/, /\.generated\.\w+$/, /\.g\.dart$/, /\.pb\.go$/, /_pb2(_grpc)?\.pyi?$/,
  /\.pb\.(h|cc)$/, /\.designer\.cs$/, /(^|\/)__snapshots__\//,
];

const GENERATED_MARKER = /@generated|do not edit|code generated .* do not edit|auto-?generated|this file is generated/i;

const TEST_PATH = [
  /(^|\/)(__tests__|__mocks__|tests?|spec|specs|e2e|cypress|playwright|integration-tests|testdata|fixtures)\//,
  /\.(test|spec|e2e|cy|stories)\.[cm]?[jt]sx?$/, /_test\.go$/, /(^|\/)test_[^/]*\.py$/, /_test\.py$/,
  /(Test|Tests|IT|Spec)\.(java|kt|scala|cs)$/, /_spec\.rb$/, /_test\.rb$/, /Test\.php$/, /_test\.exs?$/,
];

const MIGRATION_PATH = [
  /(^|\/)migrations?\//, /(^|\/)db\/migrate\//, /(^|\/)alembic\/versions\//, /(^|\/)flyway\//,
  /(^|\/)changelog\/.*\.(xml|ya?ml|sql)$/, /(^|\/)V\d+(_\d+)*__[^/]+\.sql$/,
];

const SCHEMA_PATH = [
  /\.prisma$/, /\.(graphql|gql)$/, /(^|\/)(openapi|swagger)[^/]*\.(ya?ml|json)$/, /\.proto$/,
  /(^|\/)db\/(schema\.rb|structure\.sql)$/, /\.avsc$/, /(^|\/)schema\.sql$/, /\.schema\.json$/,
];

const CI_PATH = [
  /^\.github\/(workflows|actions)\//, /^\.gitlab-ci\.ya?ml$/, /^\.gitlab\//, /^\.circleci\//, /(^|\/)Jenkinsfile$/,
  /^azure-pipelines\.ya?ml$/, /^\.buildkite\//, /^bitbucket-pipelines\.yml$/, /^\.travis\.yml$/, /^\.drone\.yml$/,
];

const INFRA_PATH = [
  /(^|\/)Dockerfile[^/]*$/i, /\.dockerfile$/i, /(^|\/)(docker-)?compose[^/]*\.ya?ml$/, /\.tf$/, /\.tfvars$/, /\.hcl$/,
  /(^|\/)(k8s|kubernetes|helm|charts|manifests|kustomize|deploy|deployment|infra|infrastructure|terraform|pulumi|ansible)\//,
  /(^|\/)serverless\.ya?ml$/, /\.bicep$/, /(^|\/)Pulumi[^/]*\.ya?ml$/, /(^|\/)fly\.toml$/, /(^|\/)vercel\.json$/,
  /(^|\/)netlify\.toml$/, /(^|\/)app\.ya?ml$/, /(^|\/)Procfile$/, /(^|\/)cdk\.json$/,
];

const I18N_PATH = /(^|\/)(locales?|i18n|l10n|lang|langs|translations|messages)\/[^]*\.(json|ya?ml|po|pot|properties|xliff|xlf|arb|strings|resx)$/;
const STYLE_EXT = /\.(css|scss|sass|less|styl|pcss|postcss)$/;
const ASSET_EXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|svg|woff2?|ttf|otf|eot|mp[34]|webm|mov|wav|ogg|pdf|zip|gz|jar|wasm)$/i;
const DOCS_PATH = [/\.(md|mdx|rst|adoc|asciidoc)$/i, /(^|\/)docs?\//, /(^|\/)(LICENSE|CHANGELOG|AUTHORS|CONTRIBUTING|NOTICE)[^/]*$/i];

const CONFIG_PATH = [
  /(^|\/)package\.json$/, /(^|\/)tsconfig[^/]*\.json$/, /(^|\/)\.[^/]*rc(\.\w+)?$/, /\.config\.[cm]?[jt]s$/,
  /(^|\/)\.env[^/]*$/, /\.(toml|ini|cfg|conf|properties)$/, /(^|\/)requirements[^/]*\.txt$/, /(^|\/)go\.mod$/,
  /(^|\/)(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|Gemfile|composer\.json|Pipfile|Makefile|CMakeLists\.txt)$/,
  /(^|\/)\.(editorconfig|gitignore|gitattributes|npmrc|nvmrc|dockerignore|prettierignore|eslintignore)$/,
  /\.(ya?ml|json|xml|plist)$/, /(^|\/)CODEOWNERS$/,
];

const any = (res: RegExp[], p: string) => res.some((re) => re.test(p));

export interface ClassifyOptions {
  /** Globs fournis par la config (`generated:`) et par `.gitattributes` (linguist-generated). */
  generatedGlobs?: string[];
  vendoredGlobs?: string[];
}

export function createClassifier(options: ClassifyOptions = {}) {
  const generatedMatch = options.generatedGlobs?.length ? picomatch(options.generatedGlobs, { dot: true }) : () => false;
  const vendoredMatch = options.vendoredGlobs?.length ? picomatch(options.vendoredGlobs, { dot: true }) : () => false;

  return function classify(path: string, head?: string): FileKind {
    const base = path.split('/').pop()!;
    if (LOCKFILES.has(base.toLowerCase())) return 'lockfile';
    if (generatedMatch(path) || vendoredMatch(path) || any(GENERATED_PATH, path)) return 'generated';
    if (head && GENERATED_MARKER.test(head.slice(0, 600))) return 'generated';
    if (any(TEST_PATH, path)) return 'test';
    if (any(MIGRATION_PATH, path) && !ASSET_EXT.test(path)) return 'migration';
    if (any(SCHEMA_PATH, path)) return 'schema';
    if (any(CI_PATH, path)) return 'ci';
    if (any(INFRA_PATH, path)) return 'infra';
    if (I18N_PATH.test(path)) return 'i18n';
    if (STYLE_EXT.test(path)) return 'style';
    if (ASSET_EXT.test(path)) return 'asset';
    if (any(DOCS_PATH, path) && !isCode(path)) return 'docs';
    if (isCode(path)) return 'source';
    if (any(CONFIG_PATH, path)) return 'config';
    return /\.txt$/i.test(path) ? 'docs' : 'config';
  };
}

/** Extrait les globs `linguist-generated` / `linguist-vendored` d'un `.gitattributes`. */
export function parseGitattributes(content: string | undefined): { generated: string[]; vendored: string[] } {
  const generated: string[] = [];
  const vendored: string[] = [];
  for (const line of (content ?? '').split('\n')) {
    const [pattern, ...attrs] = line.trim().split(/\s+/);
    if (!pattern || pattern.startsWith('#')) continue;
    const glob = pattern.startsWith('/') ? pattern.slice(1) : pattern.includes('/') ? pattern : `**/${pattern}`;
    if (attrs.some((a) => a === 'linguist-generated' || a === 'linguist-generated=true')) generated.push(glob);
    if (attrs.some((a) => a === 'linguist-vendored' || a === 'linguist-vendored=true')) vendored.push(glob);
  }
  return { generated, vendored };
}

export const SKIP_REASONS = {
  lockfile: 'Lockfile régénéré automatiquement',
  generated: 'Fichier généré',
  whitespace: 'Formatage uniquement (espaces)',
  rename: 'Renommage sans modification du contenu',
} as const;
