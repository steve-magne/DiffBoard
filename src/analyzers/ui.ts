import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import nodePath from 'node:path';
import path from 'node:path/posix';
import { MANIFEST_FILE, routeSlug, type CaptureManifestEntry } from '../capture.js';
import { languageOf } from '../classify.js';
import type { AnalysisContext } from '../context.js';
import { addedLines, removedLines } from '../diff.js';
import { parseJsonc, resolveImport, type ImportGraph, type ResolverEnv } from '../graph/imports.js';
import { extractExports } from '../graph/symbols.js';
import type { UiCaptureConfig } from '../map/project.js';
import type { FileChange, FileKind, Finding, Screenshot, UiComponent, UiResult, UiRoute, UiStyleChange, UiToken } from '../types/index.js';
import { compareImages } from '../visual.js';
import { cmp, finding, uniqueFindings } from './util.js';
import { count as plural, tr } from '../i18n.js';

// Spectre « interface » : pages (routes) touchées directement ou via le graphe d'imports, composants
// et leurs props, feuilles de style et variables CSS, comparaison des captures d'écran base/head.
// Tout est lexical (regex) et déterministe. ponytail: pas d'AST ; les déclarations exotiques
// (props calculées, routes générées dynamiquement) sont manquées — passer à un parseur si besoin.

const UI_KINDS = new Set<FileKind>(['source', 'style', 'i18n', 'asset']);
const MAX_VIA = 5;
const MAX_SELECTORS = 40;
const BFS_LIMIT = 50_000;
/**
 * Nombre de pixels différents au-delà duquel une capture est « changée » (pixelmatch ignore déjà l'anticrénelage).
 * Plancher absolu et non ratio : un prix ou un mot modifié ne pèse que quelques centaines de pixels sur une pleine page.
 * ponytail: plancher fixe ; rendre configurable (ui.minDiffPixels) si un rendu bruité le dépasse.
 */
const MIN_CHANGED_PIXELS = 10;
const VERY_DIFFERENT_RATIO = 0.05;

const pct = (r: number) => tr(`${(Math.round(r * 1000) / 10).toLocaleString('fr-FR')} %`, `${Math.round(r * 1000) / 10}%`);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const list = (items: string[], max = 5) => items.slice(0, max).join(', ') + (items.length > max ? ` (+${items.length - max})` : '');

function addTo<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

// ───────────────────────────── frameworks ─────────────────────────────

const FRAMEWORK_DEPS: [RegExp, string][] = [
  [/^next$/, 'Next.js'], [/^nuxt3?$/, 'Nuxt'], [/^@sveltejs\/kit$/, 'SvelteKit'], [/^@remix-run\//, 'Remix'],
  [/^astro$/, 'Astro'], [/^@angular\/core$/, 'Angular'], [/^gatsby$/, 'Gatsby'], [/^vue$/, 'Vue'], [/^react$/, 'React'],
  [/^svelte$/, 'Svelte'], [/^preact$/, 'Preact'], [/^solid-js$/, 'Solid'], [/^react-router(-dom)?$/, 'React Router'],
  [/^vue-router$/, 'Vue Router'],
];
const FRAMEWORK_FILES: [RegExp, string][] = [
  [/(^|\/)next\.config\.[cm]?[jt]s$/, 'Next.js'], [/(^|\/)nuxt\.config\.[cm]?[jt]s$/, 'Nuxt'], [/(^|\/)svelte\.config\.[cm]?js$/, 'Svelte'],
  [/(^|\/)astro\.config\.[cm]?[jt]s$/, 'Astro'], [/(^|\/)angular\.json$/, 'Angular'], [/(^|\/)remix\.config\.[cm]?js$/, 'Remix'],
  [/(^|\/)gatsby-config\.[cm]?[jt]s$/, 'Gatsby'],
];
/** Frameworks qui définissent leurs routes : les fichiers HTML ne sont alors pas des pages. */
const ROUTING = new Set(['Next.js', 'Nuxt', 'SvelteKit', 'Remix', 'Astro', 'Gatsby', 'Angular', 'React Router', 'Vue Router']);
/** Routeurs configurés dans le code (`{ path, component }`, `<Route path element>`). */
const CONFIG_ROUTERS = new Set(['React Router', 'Vue Router', 'Angular']);
const IGNORED = /(^|\/)(node_modules|\.next|\.nuxt|\.svelte-kit|\.output|dist|build|coverage)\//;

function detectFrameworks(ctx: AnalysisContext): Set<string> {
  const found = new Set<string>();
  for (const p of ctx.headPaths) {
    if (IGNORED.test(p)) continue;
    for (const [re, label] of FRAMEWORK_FILES) if (re.test(p)) found.add(label);
    if (!/(^|\/)package\.json$/.test(p)) continue;
    const pkg = parseJsonc(ctx.readHead(p));
    if (!pkg || typeof pkg !== 'object') continue;
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const deps = pkg[field];
      if (!deps || typeof deps !== 'object') continue;
      for (const name of Object.keys(deps)) for (const [re, label] of FRAMEWORK_DEPS) if (re.test(name)) found.add(label);
    }
  }
  return found;
}

// ───────────────────────────── routes ─────────────────────────────

interface RouteDef {
  route: string;
  /** Application du monorepo qui déclare la route (`apps/admin`), absente hors monorepo. */
  app?: string;
  file: string;
  /** Fichier principal de la route (page) ; sinon fichier annexe (loader SvelteKit…). */
  primary: boolean;
}
/** Fichier qui enveloppe toutes les routes dont un fichier commence par `prefix` (layout, _app, root…). */
interface LayoutDef {
  file: string;
  prefix: string;
}
interface Collected {
  defs: RouteDef[];
  layouts: LayoutDef[];
  /** Dépendances implicites [dépendance, dépendant] (ex. `<script src>` d'une page HTML). */
  edges: [string, string][];
  detected: Set<string>;
}

// Conventions avec ou sans `src/`, et dans un monorepo `apps/x/` ou `packages/x/`.
const P = '((?:(?:apps|packages)/[^/]+/)?(?:src/)?)';
const conv = (body: string) => new RegExp(`^${P}${body}$`);
const NEXT_PAGE = conv('app/(?:(.+)/)?page\\.(?:[jt]sx?|mdx)');
const NEXT_LAYOUT = conv('app/(?:(.+)/)?(?:layout|template)\\.[jt]sx?');
const PAGES_DIR = conv('pages/(.+)\\.(?:[jt]sx?|mdx?)');
const SVELTEKIT = conv('routes/(?:(.+)/)?\\+(page|layout)(?:\\.server)?\\.(?:svelte|[jt]s)');
const NUXT_PAGE = conv('((?:app/)?)pages/(.+)\\.vue');
const NUXT_LAYOUT = conv('((?:app/)?)(?:layouts/.+\\.vue|app\\.vue)');
const ASTRO_PAGE = conv('pages/(.+)\\.(?:astro|mdx?|html)');
const REMIX_ROUTE = conv('app/routes/([^/]+?)(?:/route)?\\.(?:[jt]sx?|mdx?)');
const REMIX_ROOT = conv('app/root\\.[jt]sx?');
const HTML = /\.html?$/i;
const STATIC_ROOTS = new Set(['public', 'static', 'www', 'site']);
const NOT_PAGES = /(^|\/)(node_modules|dist|build|out|coverage|vendor|templates?|tests?|__tests__|fixtures|e2e|src|app|lib|components|examples?|docs?|\.[^/]+)\//;
const CONFIG_CANDIDATE = /\.(?:[cm]?[jt]sx?|vue)$/;
const TESTLIKE = /(^|\/)(__tests__|__mocks__|tests?|spec|e2e|cypress|fixtures)\/|\.(test|spec|stories|cy)\.[^/]+$/;
const ROUTER_HINT = /['"](?:react-router(?:-dom)?|vue-router|@angular\/router|@tanstack\/react-router)['"]/;

const isGroup = (s: string) => /^\(.*\)$/.test(s);
/** Application d'un monorepo contenant le fichier (`apps/admin/app/page.tsx` → `apps/admin`). */
const appOf = (p: string) => /^((?:apps|packages)\/[^/]+)\//.exec(p)?.[1];
/** Clé d'une route : deux applications d'un monorepo peuvent servir la même URL. */
const routeKey = (app: string | undefined, route: string) => `${app ?? ''}\u0000${route}`;
/** Libellé d'une route dans les listes (`usedBy`, constats) : `apps/admin:/settings` en monorepo, l'URL sinon. */
const routeLabel = (app: string | undefined, route: string) => (app ? `${app}:${route}` : route);
const toRoute = (segs: string[]) => `/${segs.filter(Boolean).join('/')}`;

function remixDef(prefix: string, name: string, file: string, out: Collected) {
  // Toute route Remix enveloppe ses enfants `parent.enfant` (routes imbriquées).
  out.layouts.push({ file, prefix: `${prefix}app/routes/${name}.` });
  const segs = name.split('.');
  const last = segs[segs.length - 1];
  if (last.startsWith('_') && last !== '_index') return; // layout sans chemin
  const route = toRoute(
    segs.map((s) => {
      let m: RegExpExecArray | null;
      if (s.startsWith('_')) return ''; // _index, layout sans chemin
      if (s === '$') return '*';
      if ((m = /^\(\$(.+)\)$/.exec(s))) return `:${m[1]}?`;
      if ((m = /^\((.+)\)$/.exec(s))) return `${m[1]}?`;
      const t = s.endsWith('_') ? s.slice(0, -1) : s;
      return t.startsWith('$') ? `:${t.slice(1)}` : t;
    }),
  );
  out.defs.push({ route, file, primary: true });
}

/** Routes et layouts déduits du seul chemin (conventions de fichiers). Retourne true si le fichier est concerné. */
function conventionDefs(p: string, fw: Set<string>, out: Collected): boolean {
  let m: RegExpExecArray | null;
  const nextApp = fw.has('Next.js') || !fw.has('Remix');
  if (nextApp && (m = NEXT_PAGE.exec(p))) {
    const segs = (m[2] ?? '').split('/').filter(Boolean);
    // Dossiers privés `_x` et routes interceptées `(.)x` : pas de page propre.
    if (segs.some((s) => s.startsWith('_') || (s.startsWith('(') && !isGroup(s)))) return true;
    out.defs.push({ route: toRoute(segs.filter((s) => !isGroup(s) && !s.startsWith('@'))), file: p, primary: true });
    out.detected.add('Next.js');
    return true;
  }
  if (nextApp && (m = NEXT_LAYOUT.exec(p))) {
    out.layouts.push({ file: p, prefix: `${m[1]}app/${m[2] ? `${m[2]}/` : ''}` });
    return true;
  }
  if ((m = SVELTEKIT.exec(p))) {
    const prefix = `${m[1]}routes/${m[2] ? `${m[2]}/` : ''}`;
    if (m[3] === 'layout') out.layouts.push({ file: p, prefix });
    else {
      const segs = (m[2] ?? '').split('/').filter((s) => s && !isGroup(s)).map((s) => s.replace(/=[\w-]+\]/g, ']'));
      out.defs.push({ route: toRoute(segs), file: p, primary: p.endsWith('.svelte') });
    }
    out.detected.add('SvelteKit');
    return true;
  }
  if (fw.has('Remix')) {
    if ((m = REMIX_ROOT.exec(p))) {
      out.layouts.push({ file: p, prefix: `${m[1]}app/routes/` });
      return true;
    }
    if ((m = REMIX_ROUTE.exec(p))) {
      remixDef(m[1], m[2], p, out);
      return true;
    }
  }
  if (fw.has('Nuxt')) {
    if ((m = NUXT_LAYOUT.exec(p))) {
      out.layouts.push({ file: p, prefix: `${m[1]}${m[2]}pages/` });
      return true;
    }
    if ((m = NUXT_PAGE.exec(p))) {
      // Nuxt 2 : `_id.vue` ; Nuxt 3 : `[id].vue`.
      const segs = m[3].split('/').filter((s) => !isGroup(s)).map((s) => (/^_\w/.test(s) ? `[${s.slice(1)}]` : s));
      if (segs[segs.length - 1] === 'index') segs.pop();
      out.defs.push({ route: toRoute(segs), file: p, primary: true });
      return true;
    }
  }
  if (fw.has('Astro') && (m = ASTRO_PAGE.exec(p))) {
    const segs = m[2].split('/');
    if (segs.some((s) => s.startsWith('_'))) return true;
    if (segs[segs.length - 1] === 'index') segs.pop();
    out.defs.push({ route: toRoute(segs), file: p, primary: true });
    return true;
  }
  if ((fw.has('Next.js') || fw.has('Gatsby')) && !fw.has('Astro') && (m = PAGES_DIR.exec(p))) {
    const segs = m[2].split('/');
    if (segs[0] === 'api') return true;
    const last = segs[segs.length - 1];
    if (/^_(app|document)$/.test(last)) {
      out.layouts.push({ file: p, prefix: `${m[1]}pages/` });
      return true;
    }
    if (segs.some((s) => s.startsWith('_'))) return true;
    if (last === 'index') segs.pop();
    out.defs.push({ route: toRoute(segs), file: p, primary: true });
    return true;
  }
  return false;
}

/** Page HTML statique : retourne la racine servie (`public/`, `''`…) ou undefined si ce n'est pas une page. */
function htmlDef(p: string, out: Collected): string | undefined {
  const segs = p.split('/');
  let root = '';
  if (STATIC_ROOTS.has(segs[0]) && segs.length > 1) root = `${segs.shift()}/`;
  else if (NOT_PAGES.test(p)) return undefined;
  if (segs.some((s) => s.startsWith('_') || s.startsWith('.'))) return undefined;
  const last = segs[segs.length - 1];
  out.defs.push({ route: /^index\.html?$/i.test(last) ? toRoute(segs.slice(0, -1)) : `/${segs.join('/')}`, file: p, primary: true });
  return root;
}

/** Scripts et feuilles de style référencés par une page HTML : dépendances implicites. */
function htmlEdges(file: string, root: string, content: string, paths: Set<string>): [string, string][] {
  const out: [string, string][] = [];
  for (const m of content.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)/gi)) {
    const spec = m[1].trim();
    if (!spec || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(spec) || HTML.test(spec)) continue;
    const candidates = spec.startsWith('/') ? [root + spec.slice(1), spec.slice(1)] : [path.join(path.dirname(file), spec)];
    const hit = candidates.find((c) => paths.has(c));
    if (hit && hit !== file) out.push([hit, file]);
  }
  return out;
}

/** Remplace les commentaires par des espaces (positions et sauts de ligne conservés). */
function blank(src: string, lineComments: boolean): string {
  const re = lineComments ? /\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*/g : /\/\*[\s\S]*?\*\//g;
  return src.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}

function normalizeRoutePath(raw: string): string | undefined {
  const r = raw.trim();
  if (/^\/?\*{1,2}$/.test(r) || r.includes('${')) return undefined; // 404 attrape-tout, chemin calculé
  return `/${r}`.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
}

/** Routes déclarées dans le code (React Router, Vue Router, Angular) : chemin + composant importé. */
function configDefs(file: string, content: string, env: ResolverEnv): RouteDef[] {
  const text = blank(content, true);
  const imports = new Map<string, string>();
  for (const m of text.matchAll(/import\s+([A-Z][\w$]*)\s*(?:,\s*\{[^}]*\})?\s*from\s*['"]([^'"]+)['"]/g)) imports.set(m[1], m[2]);
  for (const m of text.matchAll(/import\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    for (const part of m[1].split(',')) {
      const local = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (local && /^[A-Z]/.test(local)) imports.set(local, m[2]);
    }
  }
  const lazy = /(?:const|let)\s+([A-Z][\w$]*)\s*=\s*(?:React\.)?(?:lazy|defineAsyncComponent|loadable)\s*\(\s*(?:async\s*)?\(\s*\)\s*=>\s*import\(\s*['"]([^'"]+)['"]/g;
  for (const m of text.matchAll(lazy)) imports.set(m[1], m[2]);

  const defs: RouteDef[] = [];
  const app = appOf(file); // l'application est celle qui déclare la route, pas celle du composant importé
  const add = (raw: string, spec: string | undefined) => {
    const route = normalizeRoutePath(raw);
    if (!route) return;
    const target = spec ? resolveImport(env, file, { spec })[0] : undefined;
    defs.push({ route, ...(app ? { app } : {}), file: target ?? file, primary: true });
  };
  // JSX : <Route path="/x" element={<Page />} /> ou component={Page}
  for (const m of text.matchAll(/<Route\b([^>]*)>/g)) {
    const p = /\bpath\s*=\s*\{?\s*['"`]([^'"`]*)['"`]/.exec(m[1]);
    if (!p) continue;
    const c = /\b(?:element|component|Component)\s*=\s*\{\s*<?\s*([A-Z][\w$]*)/.exec(m[1]);
    add(p[1], c ? imports.get(c[1]) : undefined);
  }
  // Objets : { path: '/x', component: Page } / element: <Page /> / component: () => import('./Page.vue')
  const paths = [...text.matchAll(/\bpath\s*:\s*['"`]([^'"`]*)['"`]/g)];
  paths.forEach((m, i) => {
    const from = m.index! + m[0].length;
    const chunk = text.slice(from, Math.min(paths[i + 1]?.index ?? text.length, from + 600));
    const dyn = /\b(?:component|lazy|loadComponent)\s*:\s*(?:async\s*)?\(\s*\)\s*=>\s*import\(\s*['"]([^'"]+)['"]/.exec(chunk);
    const named = /\b(?:element|component|Component)\s*:\s*<?\s*([A-Z][\w$]*)/.exec(chunk);
    add(m[1], dyn?.[1] ?? (named ? imports.get(named[1]) : undefined));
  });
  return defs;
}

interface Side {
  /** clé (app, route) → fichier principal et fichiers qui la composent. */
  routes: Map<string, { app?: string; route: string; file: string; members: string[] }>;
  /** fichier → clés des routes dont il fait partie. */
  memberOf: Map<string, string[]>;
  /** Arêtes inverses implicites : fichier → fichiers qui en dépendent (layouts, scripts HTML). */
  implicit: Map<string, Set<string>>;
  graph: ImportGraph;
}

type ContentDefs = Map<string, { defs: RouteDef[]; edges: [string, string][] }>;

function collect(ctx: AnalysisContext, side: 'head' | 'base', fw: Set<string>, changed: Set<string>, headContent?: ContentDefs) {
  const paths = side === 'head' ? ctx.headPaths : ctx.basePaths;
  const read = side === 'head' ? ctx.readHead : ctx.readBase;
  const c: Collected = { defs: [], layouts: [], edges: [], detected: new Set() };
  const staticHtml = ![...fw].some((f) => ROUTING.has(f));
  const scanConfig = [...fw].some((f) => CONFIG_ROUTERS.has(f));
  const pathSet = new Set(paths);
  // Résultats dépendant du contenu : réutilisés pour la base quand le fichier n'a pas changé (évite de relire la base).
  const content: ContentDefs = new Map();
  const fromContent = (p: string, compute: (text: string) => { defs: RouteDef[]; edges: [string, string][] }) => {
    const cached = side === 'base' && headContent && !changed.has(p) ? headContent.get(p) : undefined;
    let r = cached;
    if (!r && !(side === 'base' && headContent && !changed.has(p))) {
      const text = read(p);
      try {
        r = text === undefined ? undefined : compute(text);
      } catch {
        r = undefined; // contenu inattendu : le fichier est ignoré plutôt que de faire échouer le rapport
      }
    }
    if (r) {
      content.set(p, r);
      c.defs.push(...r.defs);
      c.edges.push(...r.edges);
    }
  };
  for (const p of paths) {
    if (IGNORED.test(p)) continue;
    const n = c.defs.length;
    if (conventionDefs(p, fw, c)) {
      const app = appOf(p);
      if (app) for (const d of c.defs.slice(n)) d.app = app;
      continue;
    }
    if (staticHtml && HTML.test(p)) {
      const probe: Collected = { defs: [], layouts: [], edges: [], detected: new Set() };
      const root = htmlDef(p, probe);
      if (root !== undefined) fromContent(p, (text) => ({ defs: probe.defs, edges: htmlEdges(p, root, text, pathSet) }));
    } else if (scanConfig && CONFIG_CANDIDATE.test(p) && !TESTLIKE.test(p)) {
      fromContent(p, (text) => ({ defs: ROUTER_HINT.test(text) ? configDefs(p, text, ctx.env[side]) : [], edges: [] }));
    }
  }
  return { collected: c, content };
}

function buildSide(c: Collected, graph: ImportGraph): Side {
  const byRoute = new Map<string, RouteDef[]>();
  for (const d of c.defs) {
    const key = routeKey(d.app, d.route);
    const arr = byRoute.get(key);
    if (arr) arr.push(d);
    else byRoute.set(key, [d]);
  }
  const routes: Side['routes'] = new Map();
  for (const key of [...byRoute.keys()].sort(cmp)) {
    const defs = byRoute.get(key)!.sort((a, b) => Number(b.primary) - Number(a.primary) || cmp(a.file, b.file));
    const { app, route } = defs[0];
    routes.set(key, { ...(app ? { app } : {}), route, file: defs[0].file, members: [...new Set(defs.map((d) => d.file))] });
  }
  const memberOf = new Map<string, string[]>();
  for (const [key, r] of routes) {
    for (const f of r.members) {
      const arr = memberOf.get(f);
      if (arr) arr.push(key);
      else memberOf.set(f, [key]);
    }
  }
  const implicit = new Map<string, Set<string>>();
  const members = [...memberOf.keys()];
  for (const l of c.layouts) for (const f of members) if (f !== l.file && f.startsWith(l.prefix)) addTo(implicit, l.file, f);
  for (const [dep, dependent] of c.edges) addTo(implicit, dep, dependent);
  return { routes, memberOf, implicit, graph };
}

interface Reach {
  /** clé de route → fichier modifié à l'origine → distance dans le graphe. */
  byRoute: Map<string, Map<string, number>>;
  /** fichier modifié → clés des routes atteintes. */
  byStart: Map<string, Set<string>>;
}

/** BFS inverse (imports + dépendances implicites) depuis chaque fichier modifié jusqu'aux fichiers de route. */
function reach(side: Side, starts: string[]): Reach {
  const byRoute: Reach['byRoute'] = new Map();
  const byStart: Reach['byStart'] = new Map();
  for (const s of starts) {
    const own = new Set(side.memberOf.get(s) ?? []);
    const dist = new Map<string, number>([[s, 0]]);
    const queue = [s];
    for (let qi = 0; qi < queue.length && qi < BFS_LIMIT; qi++) {
      const f = queue[qi];
      const d = dist.get(f)!;
      for (const route of side.memberOf.get(f) ?? []) {
        if (own.has(route)) continue; // le fichier fait partie de la route : elle est « modifiée », pas « impactée »
        let m = byRoute.get(route);
        if (!m) byRoute.set(route, (m = new Map()));
        if (!m.has(s)) m.set(s, d);
        addTo(byStart, s, route);
      }
      for (const next of [side.graph.rdeps.get(f), side.implicit.get(f)]) {
        for (const n of next ?? []) {
          if (dist.has(n)) continue;
          dist.set(n, d + 1);
          queue.push(n);
        }
      }
    }
  }
  return { byRoute, byStart };
}

// ───────────────────────────── composants & props ─────────────────────────────

const COMPONENT_FILE = /\.(?:tsx|jsx|vue|svelte|astro)$/;

function pascal(file: string): string {
  const parts = file.split('/');
  let base = parts.pop()!.replace(/\.[^.]+$/, '');
  if (base === 'index' && parts.length) base = parts.pop()!;
  return base.replace(/(?:^|[-_.\s]+)(\w)/g, (_m, c: string) => c.toUpperCase());
}

/** Composants exportés (nom PascalCase) et ligne de déclaration. */
function componentNames(file: string, content: string | undefined): { name: string; line: number }[] {
  if (content === undefined) return [];
  if (!/\.[jt]sx$/.test(file)) return [{ name: pascal(file), line: 1 }]; // SFC Vue / Svelte / Astro
  const out: { name: string; line: number }[] = [];
  const push = (name: string, line: number) => {
    if (/^[A-Z][A-Za-z0-9_$]*$/.test(name) && !/^[A-Z0-9_]+$/.test(name) && !/Context$/.test(name) && !out.some((o) => o.name === name)) {
      out.push({ name, line });
    }
  };
  for (const e of extractExports(file, content)) {
    if (!['function', 'const', 'let', 'var', 'class', 'default', 'reexport'].includes(e.kind)) continue;
    if (e.kind === 'reexport' && /\bfrom\b/.test(e.signature)) continue; // fichier « barrel »
    if (e.name !== 'default') push(e.name, e.line);
    else push(/export\s+default\s+(?:(?:React\.)?(?:memo|forwardRef|observer)\s*\(\s*)?([A-Z][\w$]*)/.exec(e.signature)?.[1] ?? pascal(file), e.line);
  }
  const anon = /^\s*export\s+default\s+(?:async\s+)?(?:function\s*\(|\()/m.exec(content);
  if (anon) push(pascal(file), content.slice(0, anon.index).split('\n').length);
  return out;
}

function skipString(src: string, i: number): number {
  const q = src[i];
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === '\\') j++;
    else if (src[j] === q || (src[j] === '\n' && q !== '`')) return j;
  }
  return src.length - 1;
}

/** Index de la parenthèse/accolade/crochet fermant celui ouvert en `open` (-1 si déséquilibré). */
function matchClose(src: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const stack: string[] = [];
  for (let j = open; j < src.length; j++) {
    const c = src[j];
    if (c === '"' || c === "'" || c === '`') j = skipString(src, j);
    else if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === '}' || c === ']') {
      if (stack.pop() !== c) return -1;
      if (!stack.length) return j;
    }
  }
  return -1;
}

/** Découpe le contenu d'un objet / type littéral en membres de premier niveau. */
function splitTop(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') i = skipString(body, i);
    else if (c === '(' || c === '{' || c === '[' || c === '<') depth++;
    else if (c === ')' || c === '}' || c === ']' || (c === '>' && body[i - 1] !== '=')) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === ',' || c === ';' || c === '\n')) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts.map((s) => s.trim()).filter(Boolean);
}

function memberKey(part: string): string | undefined {
  const m = /^(?:readonly\s+)?(?:['"]([^'"]+)['"]|([A-Za-z_$][\w$]*))\s*\??\s*(?:[:(<=]|$)/.exec(part);
  return m ? (m[1] ?? m[2]) : undefined;
}

const skipWs = (s: string, i: number) => {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
};

/** Dernier identifiant d'une expression de type : `FC<Props>` → Props, `forwardRef<El, Props>` → Props. */
const lastIdent = (s: string) => s.match(/[A-Za-z_$][\w$]*/g)?.pop();

/**
 * Props d'un composant : déstructuration de la signature, type/interface des props, `defineProps` (Vue),
 * `export let` / `$props()` (Svelte), `interface Props` (Astro). undefined si la déclaration est introuvable.
 */
export function propsOf(file: string, content: string | undefined, name: string): string[] | undefined {
  if (content === undefined) return undefined;
  const text = blank(content, true);
  const keys = new Set<string>();
  let known = false;
  const addObj = (open: number): number => {
    const close = matchClose(text, open);
    if (close < 0) return -1;
    for (const part of splitTop(text.slice(open + 1, close))) {
      const k = memberKey(part);
      if (k) keys.add(k);
    }
    known = true;
    return close;
  };
  const addType = (typeName: string | undefined) => {
    if (!typeName) return;
    const t = escapeRe(typeName);
    const m = new RegExp(`\\b(?:interface\\s+${t}\\b[^{]*\\{|type\\s+${t}\\b\\s*(?:<[^>]*>)?\\s*=[^;{]*\\{)`).exec(text);
    if (m) addObj(m.index + m[0].length - 1);
  };

  if (/\.svelte$/.test(file)) {
    for (const m of text.matchAll(/\bexport\s+let\s+([\w$]+)/g)) keys.add(m[1]);
    const p = /\$props\s*\(/.exec(text);
    if (p) {
      const open = text.indexOf('{', text.lastIndexOf('let', p.index));
      if (open >= 0 && open < p.index) addObj(open);
    }
    return [...keys].sort();
  }
  if (/\.vue$/.test(file)) {
    let m: RegExpExecArray | null;
    if ((m = /\bdefineProps\s*<\s*\{/.exec(text))) addObj(m.index + m[0].length - 1);
    else if ((m = /\bdefineProps\s*<\s*([\w$]+)\s*>/.exec(text))) addType(m[1]);
    else if ((m = /\b(?:defineProps\s*\(|props\s*:)\s*([{[])/.exec(text))) {
      const open = m.index + m[0].length - 1;
      if (m[1] === '{') addObj(open);
      else for (const s of text.slice(open, Math.max(open, matchClose(text, open))).matchAll(/['"]([\w$-]+)['"]/g)) keys.add(s[1]);
    }
    return [...keys].sort();
  }
  if (/\.astro$/.test(file)) {
    addType('Props');
    return [...keys].sort();
  }

  // React / Preact / Solid
  const n = escapeRe(name);
  let open = -1;
  let typeName: string | undefined;
  // `const A = forwardRef<El, Props>(function A(props, ref) …)` : la variable prime sur la fonction interne.
  const v = new RegExp(`\\b(?:const|let|var)\\s+${n}\\s*(?::\\s*([^=]+?))?\\s*=\\s*`).exec(text);
  if (v) {
    if (v[1]) typeName = lastIdent(v[1]);
    const rest = text.slice(v.index + v[0].length);
    const w = /^(?:(?:React\.)?(?:memo|forwardRef|observer)\s*(<[^>]*>)?\s*\(\s*)*(?:async\s*)?(?:function\s*[\w$]*\s*)?(?:<[^>]*>\s*)?\(/.exec(rest);
    if (w) {
      open = v.index + v[0].length + w[0].length - 1;
      if (w[1] && !typeName) typeName = lastIdent(w[1]);
    } else if (/^(?:async\s*)?[\w$]+\s*=>/.test(rest)) known = true; // `props => …` sans type : props inconnues
  }
  const fn = open < 0 && !known ? new RegExp(`\\bfunction\\s+${n}\\s*(?:<[^>]*>)?\\s*\\(`).exec(text) : null;
  if (fn) open = fn.index + fn[0].length - 1;
  else if (open < 0 && !typeName) {
    const cls = new RegExp(`\\bclass\\s+${n}\\s+extends\\s+(?:React\\.)?(?:Pure)?Component\\s*<\\s*([\\w$]+)`).exec(text);
    if (cls) typeName = cls[1];
  }
  if (open >= 0) {
    known = true;
    let j = skipWs(text, open + 1);
    if (text[j] === '{') {
      const close = addObj(j);
      if (close > 0) {
        j = skipWs(text, close + 1);
        if (text[j] === ':') {
          j = skipWs(text, j + 1);
          if (text[j] === '{') addObj(j);
          else typeName ??= lastIdent(/^[\w$.]+(?:<[^>]*>)?/.exec(text.slice(j))?.[0] ?? '');
        }
      }
    } else {
      const pm = /^[\w$]+\s*\??\s*:\s*/.exec(text.slice(j));
      if (pm) {
        const k = j + pm[0].length;
        if (text[k] === '{') addObj(k);
        else typeName ??= lastIdent(/^[\w$.]+(?:<[^>]*>)?/.exec(text.slice(k))?.[0] ?? '');
      }
    }
  }
  addType(typeName);
  if (!keys.size) addType(`${name}Props`); // convention `ButtonProps`
  return known || keys.size ? [...keys].sort() : undefined;
}

/** Le composant `name` est-il touché par les lignes `hits` ? (de sa déclaration à l'export suivant) */
function touchedRange(file: string, content: string | undefined, line: number, hits: Set<number>): boolean {
  if (content === undefined || !hits.size) return false;
  const starts = [...new Set(extractExports(file, content).map((e) => e.line))].sort((a, b) => a - b);
  const end = starts.find((s) => s > line) ?? Infinity;
  for (const h of hits) if (h >= line && h < end) return true;
  return false;
}

// ───────────────────────────── styles ─────────────────────────────

interface CssBlock {
  full: string;
  start: number;
  end: number;
  startOffset: number;
  endOffset: number;
}

function combineSelector(parent: string | undefined, sel: string): string {
  if (!parent) return sel;
  if (parent.startsWith('@') || sel.startsWith('@')) return `${parent} ${sel}`;
  if (parent.includes(',')) return sel; // ponytail: pas de produit cartésien des sélecteurs multiples
  return sel.includes('&') ? sel.replace(/&/g, parent) : `${parent} ${sel}`;
}

/** Blocs `sélecteur { … }` avec leurs lignes, imbrication SCSS/LESS résolue (`&`). */
export function cssBlocks(src: string, lang: string | undefined): CssBlock[] {
  const text = blank(src, lang !== 'css');
  const blocks: CssBlock[] = [];
  const stack: CssBlock[] = [];
  let line = 1;
  let preludeStart = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    else if (c === '{') {
      if (text[i - 1] === '#') {
        // interpolation SCSS #{…}
        const j = text.indexOf('}', i);
        if (j < 0) break;
        line += (text.slice(i, j).match(/\n/g) ?? []).length;
        i = j;
        continue;
      }
      const raw = text.slice(preludeStart, i);
      const lead = raw.length - raw.trimStart().length;
      const sel = raw.trim().replace(/\s+/g, ' ');
      const block: CssBlock = {
        full: combineSelector(stack[stack.length - 1]?.full, sel),
        start: line - (raw.slice(lead).match(/\n/g) ?? []).length,
        end: line,
        startOffset: preludeStart + lead,
        endOffset: text.length,
      };
      blocks.push(block);
      stack.push(block);
      preludeStart = i + 1;
    } else if (c === '}') {
      const b = stack.pop();
      if (b) {
        b.end = line;
        b.endOffset = i;
      }
      preludeStart = i + 1;
    } else if (c === ';') preludeStart = i + 1;
  }
  for (const b of stack) b.end = line;
  return blocks;
}

function innermost(blocks: CssBlock[], test: (b: CssBlock) => boolean): CssBlock | undefined {
  let best: CssBlock | undefined;
  for (const b of blocks) if (test(b) && (!best || b.startOffset >= best.startOffset)) best = b;
  return best;
}

interface TokenDecl {
  name: string;
  scope: string;
  value: string;
  line: number;
}

/** Variables CSS (`--x`), SCSS (`$x`) et LESS (`@x`) déclarées, par portée (dernière déclaration gagnante). */
export function cssTokens(src: string | undefined, lang: string | undefined): Map<string, TokenDecl> {
  const out = new Map<string, TokenDecl>();
  if (src === undefined) return out;
  const text = blank(src, lang !== 'css');
  const blocks = cssBlocks(src, lang);
  const res = [/(?<=(?:^|[;{}])\s*)(--[\w-]+)\s*:\s*([^;{}\n]*)/g];
  if (lang === 'scss' || lang === 'sass') res.push(/(?<=(?:^|[;{}])\s*)(\$[\w-]+)\s*:\s*([^;{}\n]*)/g);
  if (lang === 'less') res.push(/(?<=(?:^|[;{}])\s*)(@[\w-]+)\s*:\s*([^;{}\n]*)/g);
  for (const re of res) {
    for (const m of text.matchAll(re)) {
      const off = m.index!;
      const scope = innermost(blocks, (b) => b.startOffset <= off && off <= b.endOffset)?.full ?? '';
      const decl = { name: m[1], scope, value: m[2].trim().replace(/\s+/g, ' '), line: text.slice(0, off).split('\n').length };
      out.set(`${scope}\u0000${decl.name}`, decl);
    }
  }
  return out;
}

const GLOBAL_SCOPE = /^(?:|:root|html|:host)(?:\s*,\s*(?::root|html|:host))*$/;

function analyzeStyle(f: FileChange, before: string | undefined, after: string | undefined) {
  const lang = languageOf(f.path);
  const selectors = new Set<string>();
  const collectSel = (src: string | undefined, lines: { line: number }[]) => {
    if (src === undefined || !lines.length) return;
    const blocks = cssBlocks(src, lang);
    for (const { line } of lines) {
      const b = innermost(blocks, (x) => x.start <= line && line <= x.end);
      if (b?.full) selectors.add(b.full.length > 120 ? `${b.full.slice(0, 119)}…` : b.full);
    }
  };
  collectSel(after, addedLines(f.hunks));
  collectSel(before, removedLines(f.hunks));
  const a = cssTokens(before, lang);
  const b = cssTokens(after, lang);
  const tokens: (UiToken & { line?: number })[] = [];
  for (const key of [...new Set([...a.keys(), ...b.keys()])]) {
    const x = a.get(key);
    const y = b.get(key);
    if (x && y && x.value === y.value) continue;
    const t = (y ?? x)!;
    tokens.push({ name: t.name, scope: t.scope, before: x?.value, after: y?.value, line: y?.line });
  }
  tokens.sort((p, q) => cmp(p.name, q.name) || cmp(p.scope ?? '', q.scope ?? ''));
  return { selectors: [...selectors].sort().slice(0, MAX_SELECTORS), tokens };
}

// ───────────────────────────── captures ─────────────────────────────

type Entry = CaptureManifestEntry & { abs?: string };

function readManifest(dir: string | undefined): Map<string, Entry> | undefined {
  const out = new Map<string, Entry>();
  if (!dir) return out;
  try {
    const raw = JSON.parse(readFileSync(nodePath.join(dir, MANIFEST_FILE), 'utf8'));
    for (const e of Array.isArray(raw?.entries) ? raw.entries : []) {
      if (typeof e?.route !== 'string' || typeof e?.viewport !== 'string') continue;
      const abs = typeof e.file === 'string' && e.file && !e.error ? nodePath.join(dir, e.file) : undefined;
      out.set(`${e.route}\u0000${e.viewport}`, { ...e, abs: abs && existsSync(abs) ? abs : undefined });
    }
    return out;
  } catch {
    return undefined;
  }
}

function pngSize(file: string): { width: number; height: number } {
  const buf = readFileSync(file);
  return buf.length >= 24 ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : { width: 0, height: 0 };
}

const SHOT_ORDER: Record<Screenshot['status'], number> = { changed: 0, added: 1, removed: 2, unchanged: 3 };

function analyzeShots(ctx: AnalysisContext, deletedRoutes: Set<string>): { shots: Screenshot[]; findings: Finding[] } {
  const { shotsBase, shotsHead, outDir } = ctx.options;
  const findings: Finding[] = [];
  if (!shotsBase && !shotsHead) return { shots: [], findings };
  const sides = { base: readManifest(shotsBase), head: readManifest(shotsHead) };
  for (const [label, m] of Object.entries(sides)) {
    if (!m) findings.push(finding('ui', 'info', `shots-manifest:${label}`, tr(`Captures ${label === 'base' ? 'de la base' : 'du head'} ignorées`, `${label === 'base' ? 'Base' : 'Head'} screenshots ignored`), { detail: tr(`${MANIFEST_FILE} introuvable ou invalide dans le dossier fourni (produit par « diffboard capture »).`, `${MANIFEST_FILE} missing or invalid in the given folder (produced by “diffboard capture”).`) }));
  }
  const base = sides.base ?? new Map<string, Entry>();
  const head = sides.head ?? new Map<string, Entry>();
  const shotsDir = outDir ? nodePath.join(outDir, 'shots') : undefined;
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  const ids = new Set<string>();
  const shots: Screenshot[] = [];
  const keys = [...new Set([...base.keys(), ...head.keys()])].sort();
  for (const key of keys) {
    const b = base.get(key);
    const h = head.get(key);
    const { route, viewport } = (h ?? b)!;
    let id = `${routeSlug(route)}@${routeSlug(viewport)}`;
    for (let n = 2; ids.has(id); n++) id = `${routeSlug(route)}-${n}@${routeSlug(viewport)}`;
    ids.add(id);
    const shot: Screenshot = { id, route, viewport, width: 0, height: 0, mismatch: 0, regions: [], status: 'unchanged' };
    const save = (src: string, suffix: string, data?: Buffer): string | undefined => {
      if (!shotsDir) return undefined;
      const name = `${id}.${suffix}.png`;
      if (data) writeFileSync(nodePath.join(shotsDir, name), data);
      else copyFileSync(src, nodePath.join(shotsDir, name));
      return `shots/${name}`;
    };
    try {
      if (b?.abs && h?.abs) {
        const d = compareImages(readFileSync(b.abs), readFileSync(h.abs), { threshold: ctx.config.ui.threshold });
        // En dessous du plancher : bruit de rendu, ni zones ni image de différences (cohérent avec « inchangée »).
        const changed = d.diffPixels > MIN_CHANGED_PIXELS;
        Object.assign(shot, { width: d.width, height: d.height, mismatch: Math.round(d.mismatch * 1e6) / 1e6, regions: changed ? d.regions : [] });
        shot.status = changed ? 'changed' : 'unchanged';
        shot.base = save(b.abs, 'base');
        shot.head = save(h.abs, 'head');
        if (changed) shot.diff = save('', 'diff', d.diffPng);
      } else if (h?.abs) {
        Object.assign(shot, pngSize(h.abs), { status: 'added' });
        shot.head = save(h.abs, 'head');
        if (b?.error && !/\b404\b/.test(b.error)) shot.error = `Base : ${b.error}`;
      } else if (b?.abs) {
        Object.assign(shot, pngSize(b.abs), { status: 'removed' });
        shot.base = save(b.abs, 'base');
        if (h?.error) shot.error = h.error;
      } else continue; // aucune image exploitable de part et d'autre
    } catch (err) {
      shot.error = `Comparaison impossible : ${String((err as Error)?.message ?? err).split('\n')[0]}`;
    }
    shots.push(shot);
  }
  shots.sort((x, y) => SHOT_ORDER[x.status] - SHOT_ORDER[y.status] || y.mismatch - x.mismatch || cmp(x.route, y.route) || cmp(x.viewport, y.viewport));

  for (const s of shots) {
    if (s.status === 'removed' && s.error && !deletedRoutes.has(s.route)) {
      findings.push(finding('ui', 'warning', `shot-error:${s.route}`, tr(`La page ${s.route} ne s'affiche plus`, `Page ${s.route} no longer renders`), { detail: tr(`Capture du head en échec (${s.error}) alors que la page s'affichait sur la base.`, `Head screenshot failed (${s.error}) while the page rendered on the base.`) }));
    }
    if (s.status === 'changed' && s.mismatch > VERY_DIFFERENT_RATIO) {
      findings.push(finding('ui', 'info', `shot-diff:${s.route}`, tr(`Rendu très différent : ${s.route}`, `Very different rendering: ${s.route}`), { detail: tr(`${pct(s.mismatch)} des pixels changent (${s.viewport}). Vérifiez que l'évolution visuelle est voulue.`, `${pct(s.mismatch)} of pixels change (${s.viewport}). Check that the visual change is intended.`) }));
    }
  }
  return { shots, findings: uniqueFindings(findings) };
}

/** Composants exportés par un fichier modifié (nom PascalCase), avec props ajoutées / retirées. */
function componentChanges(ctx: AnalysisContext, f: FileChange, used: string[]): (UiComponent & { line: number })[] {
  const oldPath = f.oldPath ?? f.path;
  const before = f.status === 'added' ? undefined : ctx.readBase(oldPath);
  const after = f.status === 'deleted' ? undefined : ctx.readHead(f.path);
  const was = componentNames(oldPath, before);
  const now = componentNames(f.path, after);
  const hitsHead = new Set(addedLines(f.hunks).map((l) => l.line));
  const hitsBase = new Set(removedLines(f.hunks).map((l) => l.line));
  const found: (UiComponent & { line: number })[] = [];
  const untouched: (UiComponent & { line: number })[] = [];
  for (const name of [...new Set([...was, ...now].map((c) => c.name))]) {
    const a = was.find((c) => c.name === name);
    const b = now.find((c) => c.name === name);
    const propsBefore = a ? propsOf(oldPath, before, name) : undefined;
    const propsAfter = b ? propsOf(f.path, after, name) : undefined;
    const c: UiComponent & { line: number } = {
      file: f.path,
      name,
      status: !a ? 'added' : !b ? 'deleted' : 'modified',
      usedBy: used,
      propsAdded: propsAfter && (propsBefore || !a) ? propsAfter.filter((p) => !propsBefore?.includes(p)) : [],
      propsRemoved: propsBefore && propsAfter ? propsBefore.filter((p) => !propsAfter.includes(p)) : [],
      line: (b ?? a)!.line,
    };
    if (f.oldPath && f.oldPath !== f.path) c.oldFile = f.oldPath;
    const single = was.length <= 1 && now.length <= 1;
    if (c.status !== 'modified' || single || c.propsAdded.length || c.propsRemoved.length || touchedRange(f.path, after, b!.line, hitsHead) || touchedRange(oldPath, before, a!.line, hitsBase)) found.push(c);
    else untouched.push(c);
  }
  // Seul du code partagé du fichier a changé (helpers, imports) : tous ses composants sont concernés.
  if (!found.length) found.push(...untouched);
  return found;
}

// ───────────────────────────── analyse ─────────────────────────────

export async function analyzeUi(ctx: AnalysisContext): Promise<UiResult> {
  const fw = detectFrameworks(ctx);
  const changed = new Set(ctx.files.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])));
  const headC = collect(ctx, 'head', fw, changed);
  const baseC = collect(ctx, 'base', fw, changed, headC.content);
  for (const d of headC.collected.detected) fw.add(d);
  const head = buildSide(headC.collected, ctx.graph.head);
  const base = buildSide(baseC.collected, ctx.graph.base);

  const isRelevant = (f: FileChange | undefined) => !!f && f.status !== 'deleted' && !f.skippable && UI_KINDS.has(f.kind);
  const starts = ctx.files.filter(isRelevant).map((f) => f.path);
  const impact = reach(head, starts);
  const deletedStarts = ctx.files.filter((f) => f.status === 'deleted' && (f.kind === 'source' || f.kind === 'style')).map((f) => f.path);
  const baseImpact = deletedStarts.length ? reach(base, deletedStarts) : { byRoute: new Map(), byStart: new Map() };
  const label = (key: string) => {
    const r = (head.routes.get(key) ?? base.routes.get(key))!;
    return routeLabel(r.app, r.route);
  };
  const usedBy = (f: FileChange) => [...((f.status === 'deleted' ? baseImpact : impact).byStart.get(f.path) ?? [])].map(label).sort(cmp);

  // ── Routes ──
  const routes: UiRoute[] = [];
  for (const key of [...new Set([...head.routes.keys(), ...base.routes.keys()])].sort(cmp)) {
    const h = head.routes.get(key);
    const b = base.routes.get(key);
    const via = [...(impact.byRoute.get(key) ?? [])].sort((x, y) => x[1] - y[1] || cmp(x[0], y[0])).map(([f]) => f);
    let status: UiRoute['status'] | undefined;
    if (h && !b) status = 'added';
    else if (!h && b) status = 'deleted';
    else if (h && b) {
      if (h.file !== b.file || h.members.some((m) => isRelevant(ctx.fileByPath.get(m)))) status = 'modified';
      else if (via.length) status = 'impacted';
    }
    if (!status) continue;
    const { app, route, file } = (h ?? b)!;
    const r: UiRoute = { route, ...(app ? { app } : {}), file, status, via: status === 'deleted' ? [] : via.slice(0, MAX_VIA) };
    if (status !== 'deleted' && via.length > MAX_VIA) r.viaTotal = via.length;
    routes.push(r);
  }

  // ── Composants (hors pages et layouts : ils apparaissent déjà dans les routes et leur « via ») ──
  const routeFiles = new Set([
    ...head.memberOf.keys(), ...base.memberOf.keys(),
    ...headC.collected.layouts.map((l) => l.file), ...baseC.collected.layouts.map((l) => l.file),
  ]);
  const components: (UiComponent & { line: number })[] = [];
  for (const f of ctx.files) {
    if (!COMPONENT_FILE.test(f.path) || f.kind !== 'source' || f.skippable || routeFiles.has(f.path)) continue;
    try {
      components.push(...componentChanges(ctx, f, usedBy(f)));
    } catch {
      /* syntaxe inattendue : composant ignoré */
    }
  }
  components.sort((a, b) => cmp(a.file, b.file) || cmp(a.name, b.name));

  // ── Styles ──
  const styles: (Omit<UiStyleChange, 'tokens'> & { tokens: (UiToken & { line?: number })[] })[] = [];
  for (const f of ctx.files) {
    if (f.kind !== 'style' || f.skippable) continue;
    const before = f.status === 'added' ? undefined : ctx.readBase(f.oldPath ?? f.path);
    const after = f.status === 'deleted' ? undefined : ctx.readHead(f.path);
    let analyzed: ReturnType<typeof analyzeStyle> = { selectors: [], tokens: [] };
    try {
      analyzed = analyzeStyle(f, before, after);
    } catch {
      /* feuille illisible : on garde le fichier sans détail */
    }
    const used = usedBy(f);
    styles.push({ file: f.path, status: f.status === 'renamed' ? 'modified' : f.status, ...analyzed, ...(used.length ? { usedBy: used } : {}) });
  }
  styles.sort((a, b) => cmp(a.file, b.file));

  // ── Captures ──
  // URL que plus aucune application ne sert : en monorepo, une autre app peut encore servir la même URL
  // (son échec de capture reste alors signalé).
  const served = new Set([...head.routes.values()].map((r) => r.route));
  const deletedRoutes = new Set(routes.filter((r) => r.status === 'deleted' && !served.has(r.route)).map((r) => r.route));
  let shots: ReturnType<typeof analyzeShots> = { shots: [], findings: [] };
  try {
    shots = analyzeShots(ctx, deletedRoutes);
  } catch (err) {
    shots.findings.push(finding('ui', 'info', 'shots-error', tr('Captures ignorées', 'Screenshots ignored'), { detail: `${tr('Comparaison des captures impossible :', 'Screenshot comparison failed:')} ${String((err as Error)?.message ?? err).split('\n')[0]}` }));
  }

  // ── Constats ──
  const findings: Finding[] = [...shots.findings];
  for (const r of routes) {
    if (r.status !== 'deleted') continue;
    const name = routeLabel(r.app, r.route);
    findings.push(finding('ui', 'warning', `route-deleted:${name}`, tr(`Page supprimée : ${name}`, `Page deleted: ${name}`), {
      detail: tr("Les liens, favoris et résultats de recherche qui pointent vers cette URL aboutiront à une erreur 404 si aucune redirection n'est prévue.", 'Links, bookmarks and search results pointing to this URL will end in a 404 unless a redirect is planned.'),
      file: r.file,
    }));
  }
  for (const s of styles) {
    const globals = s.tokens.filter((t) => GLOBAL_SCOPE.test(t.scope ?? '') && t.before !== undefined);
    if (!globals.length) continue;
    const names = globals.map((t) => t.name);
    const many = globals.length > 1;
    const lines = globals.map((t) => `${t.name} : ${t.before} → ${t.after ?? tr('supprimée', 'removed')}`);
    const removed = globals.filter((t) => t.after === undefined).map((t) => t.name);
    if (removed.length) {
      const users = stillUsed(ctx, removed, s.file);
      for (const [name, n] of users) lines.push(tr(`${name} est encore utilisée dans ${plural(n, 'fichier', 'file')}.`, `${name} is still used in ${plural(n, 'fichier', 'file')}.`));
    }
    lines.push(s.usedBy?.length ? `${tr('Pages concernées', 'Affected pages')} (${s.usedBy.length}) : ${list(s.usedBy)}.` : tr('Toutes les pages qui chargent cette feuille de style sont concernées.', 'Every page loading this stylesheet is affected.'));
    findings.push(finding('ui', 'warning', `global-token:${s.file}`, globals.length <= 3
      ? tr(`Variable${many ? 's' : ''} CSS globale${many ? 's' : ''} modifiée${many ? 's' : ''} : ${names.join(', ')}`, `Global CSS variable${many ? 's' : ''} changed: ${names.join(', ')}`)
      : tr(`${globals.length} variables CSS globales modifiées`, `${globals.length} global CSS variables changed`), {
      detail: lines.join('\n'),
      file: s.file,
      line: globals.find((t) => t.line)?.line,
    }));
  }
  for (const c of components) {
    if (c.status !== 'modified' || !c.propsRemoved.length) continue;
    const importers = ctx.graph.head.rdeps.get(c.file)?.size ?? 0;
    if (!importers && !c.usedBy.length) continue;
    const where = [importers ? `${tr('importé par', 'imported by')} ${plural(importers, 'fichier', 'file')}` : '', c.usedBy.length ? `${tr('affiché sur', 'shown on')} ${plural(c.usedBy.length, 'page', 'page')} (${list(c.usedBy, 3)})` : ''].filter(Boolean).join(', ');
    findings.push(finding('ui', 'warning', `props-removed:${c.file}#${c.name}`, tr(`Props retirées de ${c.name} : ${c.propsRemoved.join(', ')}`, `Props removed from ${c.name}: ${c.propsRemoved.join(', ')}`), {
      detail: `${where[0].toUpperCase()}${where.slice(1)}. ${tr("Vérifiez qu'aucun appel ne passe encore ces props : TypeScript les refusera, JavaScript les ignorera silencieusement.", 'Check that no call still passes these props: TypeScript will reject them, JavaScript will silently ignore them.')}`,
      file: c.file,
      line: c.line,
    }));
  }
  const impacted = routes.filter((r) => r.status === 'impacted');
  const total = head.routes.size;
  if (impacted.length >= 10 || (total >= 4 && impacted.length / total >= 0.5)) {
    const causes = new Map<string, number>();
    for (const r of impacted) for (const f of impact.byRoute.get(routeKey(r.app, r.route))?.keys() ?? []) causes.set(f, (causes.get(f) ?? 0) + 1);
    const top = [...causes].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, 3).map(([f, n]) => `${f} (${plural(n, 'page', 'page')})`);
    findings.push(finding('ui', 'info', 'many-routes', tr(`${impacted.length} pages sur ${total} impactées indirectement`, `${impacted.length} of ${total} pages indirectly impacted`), {
      detail: tr(
        `Changements partagés les plus diffusés : ${top.join(', ')}. Vérifiez le rendu de plusieurs pages, pas seulement celles modifiées.`,
        `Most widespread shared changes: ${top.join(', ')}. Check the rendering of several pages, not only the changed ones.`,
      ),
    }));
  }

  return {
    frameworks: [...fw].sort(cmp),
    routes,
    components: components.map(({ line: _line, ...c }) => c),
    styles: styles.map((s) => ({ ...s, tokens: s.tokens.map(({ line: _line, ...t }) => t) })),
    screenshots: shots.shots,
    findings: uniqueFindings(findings),
  };
}

/** Nombre de fichiers (hors feuille d'origine) qui référencent encore `var(--x)` / `$x` / `@x`. */
function stillUsed(ctx: AnalysisContext, names: string[], origin: string): Map<string, number> {
  const out = new Map<string, number>();
  // `(?![\w-])` et non `\b` : `--x` ne doit pas compter `var(--x-dark)` comme une utilisation.
  const res = names.map((n) => [n, new RegExp(`${n.startsWith('--') ? 'var\\(\\s*' : ''}${escapeRe(n)}(?![\\w-])`)] as const);
  for (const p of ctx.headPaths) {
    if (p === origin || IGNORED.test(p) || !/\.(?:css|scss|sass|less|[jt]sx?|vue|svelte|astro|html)$/.test(p)) continue;
    const text = ctx.readHead(p);
    if (!text) continue;
    for (const [n, re] of res) if (re.test(text)) out.set(n, (out.get(n) ?? 0) + 1);
  }
  return out;
}

// ───────────────────────────── captures à réaliser ─────────────────────────────

/** Route concrète : `[id]`, `[...slug]`, `:id` et `*` remplacés par `params[nom]` (défaut « 1 »). */
export function concreteRoute(route: string, params: Record<string, string> = {}): string {
  return route
    .replace(/\[\[?(?:\.\.\.)?([^\]]+)\]\]?/g, (_m, name: string) => params[name] ?? '1')
    .replace(/:([A-Za-z_$][\w$]*)\??/g, (_m, name: string) => params[name] ?? '1')
    .replace(/\*/g, () => params['*'] ?? '1');
}

/**
 * Routes concrètes à capturer : `config.routes` si fourni, sinon les routes impactées de `ui` ;
 * segments dynamiques substitués (`config.params`), sans doublon, au plus `config.maxRoutes`.
 * ponytail: une URL de base ne sert qu'une application ; en monorepo, les routes de toutes les apps sont
 * mêlées (ordre déterministe, URL dédoublonnées). Piste : filtrer par `app` (option dédiée) si besoin.
 */
export function routesToCapture(ui: Pick<UiResult, 'routes'>, config: UiCaptureConfig): string[] {
  const max = config.maxRoutes > 0 ? config.maxRoutes : Infinity;
  let candidates: string[];
  if (config.routes?.length) candidates = config.routes;
  else {
    const indirect = (r: UiRoute) => (r.status === 'impacted' ? 1 : 0);
    const weight = (r: UiRoute) => r.viaTotal ?? r.via.length;
    candidates = ui.routes
      .filter((r) => r.status !== 'deleted')
      .sort((a, b) => indirect(a) - indirect(b) || (indirect(a) ? weight(b) - weight(a) : 0) || cmp(a.route, b.route) || cmp(a.app ?? '', b.app ?? ''))
      .map((r) => r.route);
  }
  const out: string[] = [];
  for (const r of candidates) {
    const c = concreteRoute(r, config.params);
    if (!out.includes(c)) out.push(c);
    if (out.length >= max) break;
  }
  return out;
}
