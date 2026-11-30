import { parseJsonc } from '../../graph/imports.js';
import type { Ecosystem } from '../../types/index.js';
import { parseToml, tableEntries, type TomlDoc, type TomlValue } from './toml.js';

// Lecture des manifestes de dépendances, un parseur lexical par format. Chaque parseur est tolérant :
// un contenu invalide donne une liste vide, jamais une exception.

export interface DeclaredDep {
  name: string;
  /** Contrainte telle qu'écrite (`^1.2.3`, `==2.0`, `v1.9.0`…) ; `''` si absente. */
  version: string;
  dev: boolean;
  section: string;
  line?: number;
}

export interface ManifestKind {
  ecosystem: Ecosystem;
  parse: (text: string) => DeclaredDep[];
  /** Lockfiles qui figent ce manifeste (cherchés dans son dossier puis ses parents). */
  locks: string[];
}

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** index → numéro de ligne (1-based). */
export function lineFinder(text: string): (index: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ───────────────────────────── npm / composer ─────────────────────────────

function jsonSections(sections: [string, boolean][]) {
  return (text: string): DeclaredDep[] => {
    const json = parseJsonc(text);
    if (!json || typeof json !== 'object') return [];
    const lineOf = lineFinder(text);
    // ponytail: ligne de la première occurrence de la clé, sans tenir compte de la section.
    const keyLine = (name: string) => {
      const i = text.search(new RegExp(`${escapeRe(JSON.stringify(name))}\\s*:`));
      return i >= 0 ? lineOf(i) : undefined;
    };
    const out: DeclaredDep[] = [];
    for (const [section, dev] of sections) {
      const deps = json[section];
      if (!deps || typeof deps !== 'object' || Array.isArray(deps)) continue;
      for (const [name, version] of Object.entries(deps)) {
        if (typeof version === 'string') out.push({ name, version, dev, section, line: keyLine(name) });
      }
    }
    return out;
  };
}

const parsePackageJson = jsonSections([
  ['dependencies', false],
  ['optionalDependencies', false],
  ['peerDependencies', false],
  ['devDependencies', true],
]);
const parseComposer = jsonSections([
  ['require', false],
  ['require-dev', true],
]);

// ───────────────────────────── Python ─────────────────────────────

/** Normalisation PEP 503 : `Django_REST.framework` → `django-rest-framework`. */
export const normalizePy = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');

/** `requests[socks]>=2.31,<3; python_version>"3.8"` → { name, version }. */
export function parsePep508(spec: string): { name: string; version: string } | undefined {
  const m = spec.trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(.*)$/s);
  if (!m) return undefined;
  let rest = m[2].split(';')[0].trim();
  if (rest.startsWith('@')) rest = rest.slice(1).trim();
  rest = rest.replace(/^\((.*)\)$/, '$1').trim();
  return { name: normalizePy(m[1]), version: rest || '*' };
}

function parseRequirements(file: string) {
  const dev = /dev|test|lint|doc|ci/i.test(base(file));
  return (text: string): DeclaredDep[] => {
    const out: DeclaredDep[] = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const start = i;
      let line = lines[i];
      while (/\\\s*$/.test(line) && i + 1 < lines.length) line = line.replace(/\\\s*$/, ' ') + lines[++i];
      line = line.replace(/(^|\s)#.*$/, '').replace(/\s--?[a-z][\w-]*(=\S+)?.*$/, '').trim();
      if (!line) continue;
      const editable = line.match(/^(?:-e|--editable)\s+(\S+)/);
      const url = editable?.[1] ?? (/^(git\+|https?:)/.test(line) ? line.split(/\s+/)[0] : undefined);
      if (url) {
        const egg = url.match(/[#&]egg=([\w.-]+)/)?.[1];
        if (egg) out.push({ name: normalizePy(egg), version: url, dev, section: base(file), line: start + 1 });
        continue;
      }
      if (line.startsWith('-')) continue; // -r, -c, --index-url…
      const dep = parsePep508(line);
      if (dep) out.push({ ...dep, dev, section: base(file), line: start + 1 });
    }
    return out;
  };
}

const DEV_GROUP = /dev|test|lint|doc|type|check|qa|ci|bench/i;

/** Valeur poetry/Pipfile/Cargo (`"^1.2"` ou `{ version = "^1.2" }`, `{ git = "…" }`, `{ path = "…" }`). */
function tableVersion(value: TomlValue): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') {
    const v = value as Record<string, TomlValue>;
    if (typeof v.version === 'string') return v.version;
    if (typeof v['version.ref'] === 'string') return `ref:${v['version.ref']}`;
    if (v.workspace === true) return 'workspace:';
    if (typeof v.git === 'string') {
      const ref = v.rev ?? v.tag ?? v.branch;
      return `git+${v.git}${typeof ref === 'string' ? `@${ref}` : ''}`;
    }
    if (typeof v.path === 'string') return `path:${v.path}`;
    if (typeof v.url === 'string') return v.url;
  }
  return '';
}

function tomlTable(doc: TomlDoc, section: string, dev: boolean, normalize: (n: string) => string = (n) => n, skip: string[] = []): DeclaredDep[] {
  return tableEntries(doc, section)
    .filter(([name]) => !skip.includes(name.toLowerCase()))
    .map(([name, e]) => ({ name: normalize(name), version: tableVersion(e.value), dev, section, line: e.line }));
}

function pep508List(doc: TomlDoc, section: string, key: string, dev: boolean, label: string): DeclaredDep[] {
  const entry = doc.get(section)?.get(key);
  if (!entry || !Array.isArray(entry.value)) return [];
  return entry.value.flatMap((s) => {
    const d = parsePep508(s);
    return d ? [{ ...d, dev, section: label, line: entry.line }] : [];
  });
}

function parsePyproject(text: string): DeclaredDep[] {
  const doc = parseToml(text);
  const out = [...pep508List(doc, 'project', 'dependencies', false, 'project.dependencies')];
  for (const [section, dev, prefix] of [
    ['project.optional-dependencies', undefined, 'optional-dependencies'],
    ['dependency-groups', true, 'dependency-groups'],
  ] as const) {
    for (const [group] of doc.get(section) ?? []) out.push(...pep508List(doc, section, group, dev ?? DEV_GROUP.test(group), `${prefix}.${group}`));
  }
  out.push(...pep508List(doc, 'tool.uv', 'dev-dependencies', true, 'tool.uv.dev-dependencies'));
  // Poetry
  out.push(...tomlTable(doc, 'tool.poetry.dependencies', false, normalizePy, ['python']));
  out.push(...tomlTable(doc, 'tool.poetry.dev-dependencies', true, normalizePy, ['python']));
  for (const section of doc.keys()) {
    const g = section.match(/^tool\.poetry\.group\.([^.]+)\.dependencies$/);
    if (g) out.push(...tomlTable(doc, section, g[1] !== 'main', normalizePy, ['python']));
  }
  return out;
}

function parsePipfile(text: string): DeclaredDep[] {
  const doc = parseToml(text);
  return [...tomlTable(doc, 'packages', false, normalizePy), ...tomlTable(doc, 'dev-packages', true, normalizePy)];
}

// ───────────────────────────── Go / Rust ─────────────────────────────

function parseGoMod(text: string): DeclaredDep[] {
  const out: DeclaredDep[] = [];
  let block = false;
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (/^require\s*\($/.test(line)) return void (block = true);
    if (block && line === ')') return void (block = false);
    const m = block ? line.match(/^(\S+)\s+(\S+)$/) : line.match(/^require\s+(\S+)\s+(\S+)$/);
    if (m) out.push({ name: m[1], version: m[2], dev: false, section: /\/\/\s*indirect/.test(raw) ? 'indirect' : 'require', line: i + 1 });
  });
  return out;
}

function parseCargo(text: string): DeclaredDep[] {
  const doc = parseToml(text);
  const out: DeclaredDep[] = [];
  for (const section of doc.keys()) {
    const m = section.match(/^(?:target\.[^.]+(?:\.[^.]+)*\.|workspace\.)?(dev-|build-)?dependencies$/);
    if (m && !section.includes('dependencies.')) out.push(...tomlTable(doc, section, m[1] === 'dev-'));
  }
  return out;
}

// ───────────────────────────── JVM / .NET ─────────────────────────────

const xmlTag = (body: string, tag: string) => body.match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`))?.[1];
const blankComments = (text: string) => text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));

function parsePom(raw: string): DeclaredDep[] {
  const text = blankComments(raw);
  const lineOf = lineFinder(text);
  const props: Record<string, string> = {};
  for (const block of text.matchAll(/<properties>([\s\S]*?)<\/properties>/g)) {
    for (const p of block[1].matchAll(/<([\w.-]+)>\s*([^<]*?)\s*<\/\1>/g)) props[p[1]] = p[2];
  }
  const out: DeclaredDep[] = [];
  for (const m of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const group = xmlTag(m[1], 'groupId');
    const artifact = xmlTag(m[1], 'artifactId');
    if (!group || !artifact) continue;
    const scope = xmlTag(m[1], 'scope') ?? 'compile';
    const version = (xmlTag(m[1], 'version') ?? '').replace(/\$\{([^}]+)\}/g, (all, k: string) => props[k] ?? all);
    out.push({ name: `${group}:${artifact}`, version, dev: scope === 'test', section: scope, line: lineOf(m.index!) });
  }
  return out;
}

const GRADLE_CONF = 'implementation|api|compileOnly|runtimeOnly|testImplementation|testCompileOnly|testRuntimeOnly|testFixturesImplementation|androidTestImplementation|debugImplementation|kapt|ksp|annotationProcessor|classpath|compile|testCompile';

function parseGradle(text: string): DeclaredDep[] {
  const lineOf = lineFinder(text);
  const re = new RegExp(`^\\s*(${GRADLE_CONF})\\s*\\(?\\s*(?:(?:platform|enforcedPlatform)\\(\\s*)?['"]([^'":\\s]+):([^'":\\s]+)(?::([^'"@\\s]+))?(?:@\\w+)?['"]`, 'gm');
  const out: DeclaredDep[] = [];
  for (const m of text.matchAll(re)) {
    out.push({ name: `${m[2]}:${m[3]}`, version: m[4] ?? '', dev: /^(test|androidTest|debug)/.test(m[1]), section: m[1], line: lineOf(m.index!) });
  }
  return out;
}

/** Catalogue de versions Gradle (`gradle/libs.versions.toml`). */
function parseVersionCatalog(text: string): DeclaredDep[] {
  const doc = parseToml(text);
  const versions = doc.get('versions');
  const out: DeclaredDep[] = [];
  for (const [alias, e] of doc.get('libraries') ?? []) {
    const v = e.value;
    let name = alias;
    let version = '';
    if (typeof v === 'string') {
      const [g, a, ver] = v.split(':');
      name = a ? `${g}:${a}` : g;
      version = ver ?? '';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const t = v as Record<string, TomlValue>;
      if (typeof t.module === 'string') name = t.module;
      else if (typeof t.group === 'string' && typeof t.name === 'string') name = `${t.group}:${t.name}`;
      const ref = t['version.ref'] ?? (t.version && typeof t.version === 'object' && !Array.isArray(t.version) ? (t.version as Record<string, TomlValue>).ref : undefined);
      version = typeof t.version === 'string' ? t.version : typeof ref === 'string' ? String(versions?.get(ref)?.value ?? `ref:${ref}`) : '';
    }
    out.push({ name, version, dev: false, section: 'libraries', line: e.line });
  }
  return out;
}

function parseNuget(raw: string): DeclaredDep[] {
  const text = blankComments(raw);
  const lineOf = lineFinder(text);
  const attr = (attrs: string, n: string) => attrs.match(new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1];
  const out: DeclaredDep[] = [];
  for (const m of text.matchAll(/<(PackageReference|PackageVersion)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g)) {
    const name = attr(m[2], 'Include') ?? attr(m[2], 'Update');
    if (!name) continue;
    const version = attr(m[2], 'Version') ?? xmlTag(m[3] ?? '', 'Version') ?? '';
    const dev = /PrivateAssets\s*=\s*["']all["']/i.test(m[2]) || /<PrivateAssets>\s*all/i.test(m[3] ?? '');
    out.push({ name, version, dev, section: m[1], line: lineOf(m.index!) });
  }
  return out;
}

// ───────────────────────────── Ruby ─────────────────────────────

function parseGemfile(text: string): DeclaredDep[] {
  const out: DeclaredDep[] = [];
  const stack: boolean[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    if (/^end\b/.test(line)) return void stack.pop();
    const inDev = stack.includes(true);
    const g = line.match(/^group\s+(.+?)\s+do\b/);
    if (g) return void stack.push(/:(development|test)\b|['"](development|test)['"]/.test(g[1]) && !/:production\b/.test(g[1]));
    if (/\bdo\s*(\|[^|]*\|)?$/.test(line) || /^(if|unless|case|begin|while)\b/.test(line)) return void stack.push(false);
    const m = line.match(/^gem\s*\(?\s*['"]([^'"]+)['"]\s*(.*)$/);
    if (!m) return;
    const [constraints, ...opts] = m[2].split(/,\s*(?=:?\w+\s*(?::|=>))/);
    let version = [...(constraints ?? '').matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]).join(', ');
    const options = opts.join(',');
    const git = options.match(/\b(git|github)\s*(?::|=>)\s*['"]([^'"]+)['"]/);
    const path = options.match(/\bpath\s*(?::|=>)\s*['"]([^'"]+)['"]/);
    if (git) version = `git+${git[1] === 'github' ? `https://github.com/${git[2]}` : git[2]}`;
    else if (path) version = `path:${path[1]}`;
    const dev = inDev || /\bgroups?\s*(?::|=>)\s*\[?\s*:?(development|test)\b/.test(options);
    out.push({ name: m[1], version, dev, section: dev ? 'development/test' : 'default', line: i + 1 });
  });
  return out;
}

// ───────────────────────────── GitHub Actions ─────────────────────────────

function parseWorkflow(text: string): DeclaredDep[] {
  const out: DeclaredDep[] = [];
  text.split('\n').forEach((raw, i) => {
    const m = raw.match(/^\s*(?:-\s+)?uses\s*:\s*['"]?([^'"\s#]+)['"]?/);
    if (!m || m[1].startsWith('./') || m[1].startsWith('docker://')) return;
    const at = m[1].lastIndexOf('@');
    out.push({ name: at > 0 ? m[1].slice(0, at) : m[1], version: at > 0 ? m[1].slice(at + 1) : '', dev: true, section: 'uses', line: i + 1 });
  });
  return out;
}

// ───────────────────────────── Détection ─────────────────────────────

const NPM_LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'];

export function manifestKind(path: string, text?: string): ManifestKind | undefined {
  if (/(^|\/)(node_modules|vendor|\.venv|venv)\//.test(path)) return undefined;
  const name = base(path);
  if (name === 'package.json') return { ecosystem: 'npm', parse: parsePackageJson, locks: NPM_LOCKS };
  if (name === 'composer.json') return { ecosystem: 'composer', parse: parseComposer, locks: ['composer.lock'] };
  if (/^requirements[^/]*\.(txt|in)$/i.test(name) || /(^|\/)requirements\/[^/]+\.(txt|in)$/.test(path)) return { ecosystem: 'pip', parse: parseRequirements(path), locks: [] };
  if (name === 'pyproject.toml') {
    const poetry = /^\s*\[tool\.poetry[.\]]/m.test(text ?? '');
    return { ecosystem: poetry ? 'poetry' : 'pip', parse: parsePyproject, locks: poetry ? ['poetry.lock'] : ['uv.lock', 'pdm.lock', 'poetry.lock'] };
  }
  if (name === 'Pipfile') return { ecosystem: 'pip', parse: parsePipfile, locks: ['Pipfile.lock'] };
  if (name === 'go.mod') return { ecosystem: 'go', parse: parseGoMod, locks: ['go.sum'] };
  if (name === 'Cargo.toml') return { ecosystem: 'cargo', parse: parseCargo, locks: ['Cargo.lock'] };
  if (name === 'pom.xml') return { ecosystem: 'maven', parse: parsePom, locks: [] };
  if (/^build\.gradle(\.kts)?$/.test(name)) return { ecosystem: 'gradle', parse: parseGradle, locks: ['gradle.lockfile'] };
  if (name === 'libs.versions.toml') return { ecosystem: 'gradle', parse: parseVersionCatalog, locks: ['gradle.lockfile'] };
  if (name === 'Gemfile') return { ecosystem: 'gem', parse: parseGemfile, locks: ['Gemfile.lock'] };
  if (/\.(cs|fs|vb)proj$/.test(name) || name === 'Directory.Packages.props') return { ecosystem: 'nuget', parse: parseNuget, locks: ['packages.lock.json'] };
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) || /(^|\/)action\.ya?ml$/.test(path)) return { ecosystem: 'actions', parse: parseWorkflow, locks: [] };
  return undefined;
}

/**
 * Clé d'une déclaration : nom, plus un marqueur pour le dev. Un paquet peut être déclaré à la fois en
 * production et en dev (`peerDependencies` + `devDependencies` d'une bibliothèque) : les deux sont suivis.
 */
export const depKey = (d: Pick<DeclaredDep, 'name' | 'dev'>) => (d.dev ? `${d.name}\0dev` : d.name);

/** Dépendances déclarées par clé `depKey` (une de production, une de dev au plus ; la première section l'emporte). */
export function declaredDeps(kind: ManifestKind, text: string | undefined): Map<string, DeclaredDep> {
  const out = new Map<string, DeclaredDep>();
  if (!text) return out;
  let list: DeclaredDep[];
  try {
    list = kind.parse(text);
  } catch {
    return out; // manifeste illisible : on l'ignore plutôt que de faire échouer le rapport
  }
  for (const d of list) {
    const prev = out.get(depKey(d));
    if (!prev) out.set(depKey(d), d);
    else if (kind.ecosystem === 'actions' && prev.version !== d.version) {
      // Même action utilisée à plusieurs versions dans le workflow.
      prev.version = [...new Set([...prev.version.split(', '), d.version])].sort().join(', ');
    }
  }
  return out;
}
