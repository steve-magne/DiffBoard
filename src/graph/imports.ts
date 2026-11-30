import path from 'node:path/posix';
import { isBuildOutput, languageOf, packageRoots } from '../classify.js';

// Graphe d'imports fichier → fichier, construit par analyse lexicale (regex) : rapide, déterministe,
// multi-langages. ponytail: pas d'AST ; quelques imports exotiques (chaînes calculées) sont manqués,
// passer à tree-sitter si la précision devient un problème.

export interface ImportGraph {
  /** fichier → fichiers du dépôt qu'il importe */
  deps: Map<string, Set<string>>;
  /** fichier → fichiers du dépôt qui l'importent */
  rdeps: Map<string, Set<string>>;
}

interface Alias {
  /** Dossier du tsconfig qui le déclare (`''` : racine ou alias implicite) : l'alias ne vaut que pour ses fichiers. */
  dir: string;
  /** Préfixe sans `*`, ex. `@/` */
  prefix: string;
  exact: boolean;
  /** Cibles (répertoire relatif au dépôt) */
  targets: string[];
}

export interface ResolverEnv {
  paths: Set<string>;
  /** répertoire → fichiers qu'il contient directement */
  dirs: Map<string, string[]>;
  /** Du tsconfig le plus profond au moins profond, puis du préfixe le plus long au plus court ; implicites en dernier. */
  aliases: Alias[];
  /** `baseUrl` des tsconfig, du plus profond au moins profond. */
  baseUrls: { dir: string; url: string }[];
  /** nom de paquet workspace → répertoire */
  packages: Map<string, string>;
  goModules: { module: string; dir: string }[];
  pythonRoots: string[];
  /** `com/acme/Foo` → fichier (Java/Kotlin/Scala) */
  jvmIndex: Map<string, string>;
  psr4: { prefix: string; dir: string }[];
}

const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.json', '.css', '.scss', '.sass', '.less'];
const IGNORED_DIRS = /(^|\/)(node_modules|vendor|\.git|\.next)\//;

/** Supprime les commentaires JSON (tsconfig) et virgules finales. */
export function parseJsonc(text: string | undefined): any {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    try {
      const cleaned = text
        .replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_m, str) => str ?? '')
        .replace(/,(\s*[}\]])/g, '$1');
      return JSON.parse(cleaned);
    } catch {
      return undefined;
    }
  }
}

export function createResolverEnv(allPaths: Iterable<string>, read: (p: string) => string | undefined): ResolverEnv {
  const all = [...allPaths];
  const roots = new Set(packageRoots(all));
  const paths = new Set<string>();
  const dirs = new Map<string, string[]>();
  for (const p of all) {
    if (IGNORED_DIRS.test(p) || isBuildOutput(p, roots)) continue;
    paths.add(p);
    const d = path.dirname(p);
    let list = dirs.get(d);
    if (!list) dirs.set(d, (list = []));
    list.push(p);
  }

  const env: ResolverEnv = { paths, dirs, aliases: [], baseUrls: [], packages: new Map(), goModules: [], pythonRoots: [''], jvmIndex: new Map(), psr4: [] };

  for (const p of paths) {
    const base = path.basename(p);
    const dir = path.dirname(p) === '.' ? '' : path.dirname(p);
    if (/^[tj]sconfig(\.[\w-]+)?\.json$/.test(base)) {
      const opts = parseJsonc(read(p))?.compilerOptions;
      if (!opts) continue;
      const baseUrl = path.join(dir, opts.baseUrl ?? '.');
      if (opts.baseUrl) env.baseUrls.push({ dir, url: baseUrl === '.' ? '' : baseUrl });
      for (const [key, targets] of Object.entries<string[]>(opts.paths ?? {})) {
        const exact = !key.endsWith('*');
        env.aliases.push({
          dir,
          prefix: key.replace(/\*$/, ''),
          exact,
          targets: (Array.isArray(targets) ? targets : []).map((t) => {
            const j = path.join(baseUrl, t.replace(/\*$/, ''));
            return j === '.' ? '' : j;
          }),
        });
      }
    } else if (base === 'package.json') {
      const name = parseJsonc(read(p))?.name;
      if (typeof name === 'string') env.packages.set(name, dir);
    } else if (base === 'go.mod') {
      const m = read(p)?.match(/^module\s+(\S+)/m);
      if (m) env.goModules.push({ module: m[1], dir });
    } else if (base === 'pyproject.toml' || base === 'setup.py' || base === 'setup.cfg') {
      env.pythonRoots.push(dir, path.join(dir, 'src'));
    } else if (base === 'composer.json') {
      const psr4 = parseJsonc(read(p))?.autoload?.['psr-4'] ?? {};
      for (const [prefix, target] of Object.entries<string | string[]>(psr4)) {
        for (const t of [target].flat()) env.psr4.push({ prefix, dir: path.join(dir, t) });
      }
    }
    if (/\.(java|kt|kts|scala)$/.test(p)) {
      // src/main/java/com/acme/Foo.java → com/acme/Foo (index par suffixe de package)
      const noExt = p.replace(/\.(java|kt|kts|scala)$/, '');
      const m = noExt.match(/(?:^|\/)(?:java|kotlin|scala)\/(.+)$/);
      env.jvmIndex.set(m ? m[1] : noExt, p);
    }
  }
  if (paths.has('src') || [...paths].some((p) => p.startsWith('src/'))) env.pythonRoots.push('src');
  // Monorepo : chaque application déclare souvent son propre `@/*` ; le tsconfig le plus proche du fichier l'emporte.
  env.aliases.sort((a, b) => b.dir.length - a.dir.length || b.prefix.length - a.prefix.length);
  env.baseUrls.sort((a, b) => b.dir.length - a.dir.length);
  // Alias implicites très répandus (Next.js, Nuxt, Vite) si aucune config ne les déclare : en dernier recours.
  if (!env.aliases.some((a) => a.prefix === '@/')) env.aliases.push({ dir: '', prefix: '@/', exact: false, targets: ['src', ''] });
  if (!env.aliases.some((a) => a.prefix === '~/')) env.aliases.push({ dir: '', prefix: '~/', exact: false, targets: ['src', 'app', ''] });
  env.goModules.sort((a, b) => b.module.length - a.module.length);
  return env;
}

// ───────────────────────────── extraction ─────────────────────────────

function stripCComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[\s;{}()])\/\/[^\n]*/g, '$1');
}

const JS_STATIC = /(?:^|[\s;}])(?:import|export)\s+(?:type\s+)?(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"\n]+)['"]/g;
const JS_CALL = /\b(?:import|require|require\.resolve|mock|requireActual|importActual)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const CSS_IMPORT = /@(?:import|use|forward)\s+(?:url\()?\s*['"]?([^'")\s;]+)/g;

export interface RawImport {
  spec: string;
  /** Python : noms importés (`from x import a, b`) pour résoudre les sous-modules. */
  names?: string[];
}

export function extractImports(file: string, content: string): RawImport[] {
  const lang = languageOf(file);
  const out: RawImport[] = [];
  const push = (spec: string, names?: string[]) => spec && out.push({ spec, names });
  switch (lang) {
    case 'typescript':
    case 'javascript':
    case 'vue':
    case 'svelte':
    case 'astro': {
      const src = stripCComments(content);
      for (const m of src.matchAll(JS_STATIC)) push(m[1]);
      for (const m of src.matchAll(JS_CALL)) push(m[1]);
      if (lang !== 'typescript' && lang !== 'javascript') for (const m of src.matchAll(CSS_IMPORT)) push(m[1]);
      break;
    }
    case 'css':
    case 'scss':
    case 'sass':
    case 'less':
      for (const m of stripCComments(content).matchAll(CSS_IMPORT)) push(m[1]);
      break;
    case 'python': {
      const src = content.replace(/#[^\n]*/g, '');
      for (const m of src.matchAll(/^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+\(?([^)\n]+(?:\n[^)\n]+)*?)\)?$/gm)) {
        push(m[1], m[2].split(',').map((n) => n.trim().split(/\s+/)[0]).filter((n) => /^\w+$/.test(n)));
      }
      for (const m of src.matchAll(/^[ \t]*import[ \t]+([\w., \t]+)$/gm)) {
        for (const part of m[1].split(',')) push(part.trim().split(/\s+/)[0]);
      }
      break;
    }
    case 'go': {
      const src = stripCComments(content);
      for (const m of src.matchAll(/^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) push(m[1]);
      for (const block of src.matchAll(/^import\s*\(([\s\S]*?)\)/gm)) {
        for (const m of block[1].matchAll(/(?:[\w.]+\s+)?"([^"]+)"/g)) push(m[1]);
      }
      break;
    }
    case 'java':
    case 'kotlin':
    case 'scala':
      for (const m of stripCComments(content).matchAll(/^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;?/gm)) push(m[1]);
      break;
    case 'rust': {
      const src = stripCComments(content);
      for (const m of src.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) push(`mod:${m[1]}`);
      for (const m of src.matchAll(/\buse\s+((?:crate|super|self)::[\w:]+)/g)) push(m[1]);
      break;
    }
    case 'ruby':
      for (const m of content.matchAll(/^\s*require(_relative)?\s*\(?\s*['"]([^'"]+)['"]/gm)) push(m[1] ? `./${m[2]}` : m[2]);
      break;
    case 'php':
      for (const m of stripCComments(content).matchAll(/^\s*use\s+([\w\\]+)(?:\s+as\s+\w+)?\s*;/gm)) push(m[1]);
      for (const m of content.matchAll(/\b(?:require|include)(?:_once)?\s*\(?\s*__DIR__\s*\.\s*['"]([^'"]+)['"]/g)) push(`.${m[1]}`);
      break;
  }
  return out;
}

// ───────────────────────────── résolution ─────────────────────────────

function tryFile(env: ResolverEnv, candidate: string, exts: string[]): string | undefined {
  let c = path.normalize(candidate).replace(/^\.\//, '').replace(/\/$/, '');
  if (c.startsWith('..')) return undefined;
  if (c === '.') c = '';
  if (c && env.paths.has(c)) return c;
  for (const e of exts) if (c && env.paths.has(c + e)) return c + e;
  const prefix = c ? `${c}/` : '';
  for (const e of exts) if (env.paths.has(`${prefix}index${e}`)) return `${prefix}index${e}`;
  return undefined;
}

function resolveJsLike(env: ResolverEnv, from: string, specRaw: string): string[] {
  const spec = specRaw.replace(/[?#].*$/, '');
  const dir = path.dirname(from);
  const attempt = (candidate: string): string | undefined => {
    const direct = tryFile(env, candidate, JS_EXTS);
    if (direct) return direct;
    // Convention ESM TypeScript : `./foo.js` désigne `./foo.ts`.
    const m = candidate.match(/^(.*)\.(m|c)?jsx?$/);
    return m ? tryFile(env, m[1], JS_EXTS) : undefined;
  };

  if (spec.startsWith('.') || spec.startsWith('/')) {
    const r = attempt(spec.startsWith('/') ? spec.slice(1) : path.join(dir, spec));
    return r ? [r] : [];
  }
  const applies = (dir: string) => dir === '' || from.startsWith(`${dir}/`);
  for (const alias of env.aliases) {
    if (!applies(alias.dir) || (alias.exact ? spec !== alias.prefix : !spec.startsWith(alias.prefix))) continue;
    const rest = alias.exact ? '' : spec.slice(alias.prefix.length);
    for (const t of alias.targets) {
      const r = attempt(path.join(t || '.', rest));
      if (r) return [r];
    }
  }
  // Paquets du monorepo (workspaces) : `@acme/ui` ou `@acme/ui/button`.
  const parts = spec.split('/');
  const pkgName = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const pkgDir = env.packages.get(pkgName);
  if (pkgDir !== undefined) {
    const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
    for (const root of sub ? [path.join(pkgDir, 'src'), pkgDir] : [path.join(pkgDir, 'src/index'), path.join(pkgDir, 'index'), path.join(pkgDir, 'src')]) {
      const r = attempt(sub ? path.join(root, sub) : root);
      if (r) return [r];
    }
  }
  for (const { dir: scope, url } of env.baseUrls) {
    if (!applies(scope)) continue;
    const r = attempt(path.join(url || '.', spec));
    if (r) return [r];
  }
  return [];
}

function resolvePython(env: ResolverEnv, from: string, imp: RawImport): string[] {
  const spec = imp.spec;
  const dots = spec.match(/^\.*/)![0].length;
  const modPath = spec.slice(dots).replace(/\./g, '/');
  const roots = dots ? [path.join(path.dirname(from), ...Array(dots - 1).fill('..'))] : env.pythonRoots;
  const out = new Set<string>();
  for (const root of roots) {
    const base = path.join(root || '.', modPath);
    const mod = tryFile(env, base, ['.py', '.pyi']) ?? tryFile(env, `${base}/__init__`, ['.py']);
    for (const name of imp.names ?? []) {
      const sub = tryFile(env, path.join(base, name), ['.py']) ?? tryFile(env, path.join(base, name, '__init__'), ['.py']);
      if (sub) out.add(sub);
    }
    if (mod && (out.size === 0 || modPath)) out.add(mod);
    if (out.size) break;
  }
  return [...out];
}

function resolveGo(env: ResolverEnv, spec: string): string[] {
  for (const { module, dir } of env.goModules) {
    if (spec !== module && !spec.startsWith(module + '/')) continue;
    const pkgDir = path.join(dir || '.', spec.slice(module.length + 1) || '.');
    return (env.dirs.get(pkgDir === '.' ? '.' : pkgDir) ?? []).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
  }
  return [];
}

function resolveJvm(env: ResolverEnv, spec: string): string[] {
  const parts = spec.split('.');
  if (parts[parts.length - 1] === '*') {
    const pkg = parts.slice(0, -1).join('/') + '/';
    return [...env.jvmIndex].filter(([k]) => k.startsWith(pkg) && !k.slice(pkg.length).includes('/')).map(([, f]) => f);
  }
  // import com.acme.Foo ou import static com.acme.Foo.bar
  for (let n = parts.length; n > 1; n--) {
    const f = env.jvmIndex.get(parts.slice(0, n).join('/'));
    if (f) return [f];
  }
  return [];
}

function resolveRust(env: ResolverEnv, from: string, spec: string): string[] {
  const dir = path.dirname(from);
  const stem = path.basename(from, '.rs');
  const modDir = ['mod', 'lib', 'main'].includes(stem) ? dir : path.join(dir, stem);
  if (spec.startsWith('mod:')) {
    const name = spec.slice(4);
    const r = tryFile(env, path.join(modDir, name), ['.rs']) ?? tryFile(env, path.join(modDir, name, 'mod'), ['.rs']);
    return r ? [r] : [];
  }
  const segs = spec.split('::');
  let base: string;
  if (segs[0] === 'crate') {
    const crateRoot = from.includes('/src/') ? from.slice(0, from.indexOf('/src/') + 4) : from.startsWith('src/') ? 'src' : dir;
    base = crateRoot;
  } else if (segs[0] === 'super') base = path.dirname(modDir);
  else base = modDir;
  for (let n = segs.length; n > 1; n--) {
    const p = path.join(base, ...segs.slice(1, n));
    const r = tryFile(env, p, ['.rs']) ?? tryFile(env, path.join(p, 'mod'), ['.rs']);
    if (r) return [r];
  }
  return [];
}

function resolvePhp(env: ResolverEnv, from: string, spec: string): string[] {
  if (spec.startsWith('./') || spec.startsWith('/')) {
    const r = tryFile(env, path.join(path.dirname(from), spec), []);
    return r ? [r] : [];
  }
  for (const { prefix, dir } of env.psr4) {
    if (!spec.startsWith(prefix)) continue;
    const r = tryFile(env, path.join(dir, spec.slice(prefix.length).replace(/\\/g, '/')), ['.php']);
    if (r) return [r];
  }
  return [];
}

function resolveRuby(env: ResolverEnv, from: string, spec: string): string[] {
  const candidates = spec.startsWith('./') ? [path.join(path.dirname(from), spec)] : [path.join('lib', spec), path.join('app', spec), spec];
  for (const c of candidates) {
    const r = tryFile(env, c, ['.rb']);
    if (r) return [r];
  }
  return [];
}

export function resolveImport(env: ResolverEnv, from: string, imp: RawImport): string[] {
  switch (languageOf(from)) {
    case 'python':
      return resolvePython(env, from, imp);
    case 'go':
      return resolveGo(env, imp.spec);
    case 'java':
    case 'kotlin':
    case 'scala':
      return resolveJvm(env, imp.spec);
    case 'rust':
      return resolveRust(env, from, imp.spec);
    case 'php':
      return resolvePhp(env, from, imp.spec);
    case 'ruby':
      return resolveRuby(env, from, imp.spec);
    default:
      return resolveJsLike(env, from, imp.spec);
  }
}

/** Dépendances d'un fichier (dédupliquées, sans lui-même). */
export function fileDeps(env: ResolverEnv, file: string, content: string): Set<string> {
  const deps = new Set<string>();
  for (const imp of extractImports(file, content)) {
    for (const target of resolveImport(env, file, imp)) if (target !== file) deps.add(target);
  }
  return deps;
}

export const GRAPH_LANGUAGES = new Set(['typescript', 'javascript', 'vue', 'svelte', 'astro', 'css', 'scss', 'sass', 'less', 'python', 'go', 'java', 'kotlin', 'scala', 'rust', 'ruby', 'php']);

const NO_ROOTS: ReadonlySet<string> = new Set();

/**
 * Fichier analysé par le graphe d'imports. `roots` : racines des paquets (`packageRoots`), pour écarter leurs
 * dossiers de build ; sans elles, seuls ceux de la racine du dépôt le sont.
 */
export function isGraphFile(file: string, roots: ReadonlySet<string> = NO_ROOTS): boolean {
  const lang = languageOf(file);
  return lang !== undefined && GRAPH_LANGUAGES.has(lang) && !IGNORED_DIRS.test(file) && !isBuildOutput(file, roots) && !file.endsWith('.d.ts');
}

export function buildGraph(env: ResolverEnv, contents: Map<string, string>): ImportGraph {
  const deps = new Map<string, Set<string>>();
  for (const [file, content] of contents) deps.set(file, fileDeps(env, file, content));
  return withReverse(deps);
}

export function withReverse(deps: Map<string, Set<string>>): ImportGraph {
  const rdeps = new Map<string, Set<string>>();
  for (const [from, targets] of deps) {
    for (const to of targets) {
      let set = rdeps.get(to);
      if (!set) rdeps.set(to, (set = new Set()));
      set.add(from);
    }
  }
  return { deps, rdeps };
}

/** Fichiers qui dépendent transitivement de `start` (BFS sur le graphe inverse). */
export function transitiveDependents(graph: ImportGraph, start: Iterable<string>, limit = Infinity): Set<string> {
  const seen = new Set<string>();
  const queue = [...start];
  const origin = new Set(queue);
  while (queue.length && seen.size < limit) {
    const f = queue.shift()!;
    for (const d of graph.rdeps.get(f) ?? []) {
      if (seen.has(d) || origin.has(d)) continue;
      seen.add(d);
      queue.push(d);
    }
  }
  return seen;
}
