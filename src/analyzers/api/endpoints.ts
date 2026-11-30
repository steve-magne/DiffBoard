import { languageOf } from '../../classify.js';
import { lineFinder } from '../deps/manifests.js';
import { cmp } from '../util.js';

// Endpoints HTTP déclarés dans le code, par analyse lexicale (une regex par famille de frameworks).
// ponytail: pas d'AST — préfixes globaux (`app.setGlobalPrefix`, `app.use('/api', router)`, `include()`
// Django), routes construites dynamiquement et `router.route('/x').get()` ne sont pas suivis. Brancher
// tree-sitter ou les introspections des frameworks si la précision devient un problème.

export interface RawEndpoint {
  method: string;
  /** Chemin normalisé : paramètres au format `{nom}`, `/` initial. */
  path: string;
  line: number;
  framework: string;
}

const HTTP = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

/** Normalise la syntaxe des paramètres de chemin (`:id`, `<int:id>`, `[id]`, `*rest`) en `{id}`. */
export function normalizePath(raw: string): string {
  let p = raw.trim();
  p = p
    .replace(/<(?:[\w.]+:)?(\w+)>/g, '{$1}') // Flask / Django
    .replace(/(^|\/):(\w+)\??/g, '$1{$2}') // Express, Rails, Gin
    .replace(/(^|\/)\*(\w+)/g, '$1{$2}') // Gin / Rails glob
    .replace(/\{(\w+):[^}]*\}/g, '{$1}'); // gorilla/mux `{id:[0-9]+}`
  if (!p.startsWith('/') && p !== '*') p = `/${p}`;
  return p.replace(/\/{2,}/g, '/');
}

/** Clé de comparaison entre deux syntaxes : paramètres anonymisés, sans `/` final. */
export const pathKey = (p: string) => p.replace(/\{[^}]*\}/g, '{}').replace(/(.)\/$/, '$1').toLowerCase();

const join = (...parts: (string | undefined)[]) => normalizePath(parts.filter((x) => x && x !== '/').join('/') || '/');

/** Masque commentaires et contenu inutile en conservant positions et retours à la ligne. */
function blank(text: string, style: 'c' | 'hash'): string {
  const re = style === 'c'
    ? /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g
    : /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|#[^\n]*/g;
  return text.replace(re, (m, str: string | undefined) => {
    if (str !== undefined) return style === 'hash' && /^("""|''')/.test(str) ? str.replace(/[^\n]/g, ' ') : str;
    return m.replace(/[^\n]/g, ' ');
  });
}

// ───────────────────────────── JavaScript / TypeScript ─────────────────────────────

/** Next.js App Router (`app/**\/route.ts`) et SvelteKit (`routes/**\/+server.ts`) : chemin déduit du dossier. */
function fileRoute(file: string): { path: string; framework: string } | undefined {
  const segs = (rel: string) =>
    rel
      .split('/')
      .filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@')) // groupes `(shop)` et slots `@modal`
      .map((s) => s.replace(/^\[\[?(?:\.\.\.)?([^\]]+)\]?\]$/, '{$1}'))
      .join('/');
  let m = file.match(/(?:^|\/)app\/(?:(.*)\/)?route\.[cm]?[jt]sx?$/);
  if (m) return { path: normalizePath(segs(m[1] ?? '')), framework: 'Next.js' };
  m = file.match(/(?:^|\/)routes\/(?:(.*)\/)?\+server\.[jt]s$/);
  if (m) return { path: normalizePath(segs(m[1] ?? '')), framework: 'SvelteKit' };
  return undefined;
}

/** Fichier dont les exports sont consommés par le framework (handlers de route), pas par des imports. */
export const isRouteFile = (file: string) => fileRoute(file) !== undefined || /(?:^|\/)pages\/api\//.test(file);
export const HTTP_METHODS = new Set(HTTP);

function jsEndpoints(file: string, raw: string): RawEndpoint[] {
  const text = blank(raw, 'c');
  const lineOf = lineFinder(text);
  const out: RawEndpoint[] = [];

  const routed = fileRoute(file);
  if (routed) {
    for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+|var\s+)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)) {
      out.push({ method: m[1], path: routed.path, line: lineOf(m.index!), framework: routed.framework });
    }
    for (const m of text.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
      for (const a of m[1].matchAll(/\bas\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|(?:^|,)\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*(?=,|$)/g)) {
        out.push({ method: a[1] ?? a[2], path: routed.path, line: lineOf(m.index!), framework: routed.framework });
      }
    }
    return out;
  }

  // Next.js Pages Router : un handler par fichier, toutes méthodes confondues.
  const pages = file.match(/(?:^|\/)pages\/api\/(.+)\.[cm]?[jt]sx?$/);
  if (pages) {
    const def = text.match(/\bexport\s+default\b/);
    if (def) {
      const rel = pages[1].replace(/(^|\/)index$/, '').replace(/\[\[?(?:\.\.\.)?([^\]]+)\]?\]/g, '{$1}');
      out.push({ method: '*', path: join('api', rel), line: lineOf(def.index!), framework: 'Next.js' });
    }
    return out;
  }

  // NestJS : préfixe de @Controller + décorateurs de méthode.
  if (/@Controller\s*\(/.test(text)) {
    const controllers = [...text.matchAll(/@Controller\s*\(\s*(?:(['"`])([^'"`]*)\1|\{[^}]*?\bpath\s*:\s*(['"`])([^'"`]*)\3[^}]*\})?[^)]*\)/g)].map((m) => ({
      at: m.index!,
      prefix: m[2] ?? m[4] ?? '',
    }));
    for (const m of text.matchAll(/@(Get|Post|Put|Patch|Delete|Head|Options|All)\s*\(\s*(?:(['"`])([^'"`]*)\2)?[^)]*\)/g)) {
      const ctrl = controllers.filter((c) => c.at < m.index!).pop();
      const method = m[1] === 'All' ? '*' : m[1].toUpperCase();
      out.push({ method, path: join(ctrl?.prefix, m[3]), line: lineOf(m.index!), framework: 'NestJS' });
    }
    return out;
  }

  // Express / Koa / Fastify / Hono : `app.get('/x', …)`, `router.post('/x', …)`.
  // ponytail: le receveur doit ressembler à une application ou un routeur, pour ne pas confondre
  // avec un client HTTP (`axios.get('/x')`) ou une Map (`cache.get('x')`).
  const framework = /['"](?:fastify)['"]/.test(raw) ? 'Fastify'
    : /['"]hono(?:\/[^'"]*)?['"]/.test(raw) ? 'Hono'
    : /['"](?:koa|@koa\/router|koa-router)['"]/.test(raw) ? 'Koa'
    : /['"]express['"]/.test(raw) ? 'Express'
    : 'Node.js';
  const re = /\b(app|router|server|routes?|fastify|hono|api|r|[a-z]\w*(?:Router|Routes|App|Server))\s*\.\s*(get|post|put|patch|delete|del|options|head|all)\s*\(\s*(['"`])(\/[^'"`]*|\*)\3/g;
  for (const m of text.matchAll(re)) {
    // `api.get('/x')` est un client HTTP sauf si le fichier importe un framework serveur.
    if (m[1] === 'api' && framework === 'Node.js') continue;
    const method = m[2] === 'all' ? '*' : m[2] === 'del' ? 'DELETE' : m[2].toUpperCase();
    out.push({ method, path: normalizePath(m[4]), line: lineOf(m.index!), framework });
  }
  return out;
}

// ───────────────────────────── Python ─────────────────────────────

function pyEndpoints(file: string, raw: string): RawEndpoint[] {
  const text = blank(raw, 'hash');
  const lineOf = lineFinder(text);
  const out: RawEndpoint[] = [];
  const framework = /^\s*(?:from|import)\s+fastapi\b/m.test(raw) ? 'FastAPI' : /^\s*(?:from|import)\s+flask\b/m.test(raw) ? 'Flask' : 'Python';

  // Préfixes des routeurs : `router = APIRouter(prefix="/items")`, `bp = Blueprint("x", __name__, url_prefix="/x")`.
  const prefixes = new Map<string, string>();
  for (const m of text.matchAll(/^\s*(\w+)\s*=\s*(?:\w+\.)?(?:APIRouter|Blueprint)\s*\(([^)]*)\)/gm)) {
    const p = m[2].match(/\b(?:url_)?prefix\s*=\s*['"]([^'"]*)['"]/);
    if (p) prefixes.set(m[1], p[1]);
  }

  for (const m of text.matchAll(/^\s*@(\w+)\.(route|api_route|get|post|put|patch|delete|head|options|websocket)\s*\(\s*['"]([^'"]*)['"]([^)]*)\)/gm)) {
    let methods: string[];
    if (m[2] === 'route' || m[2] === 'api_route') {
      const list = m[4].match(/\bmethods\s*=\s*[[(]([^\])]*)[\])]/);
      methods = list ? [...list[1].matchAll(/['"](\w+)['"]/g)].map((x) => x[1].toUpperCase()) : ['GET'];
    } else methods = [m[2] === 'websocket' ? 'WS' : m[2].toUpperCase()];
    for (const method of methods) out.push({ method, path: join(prefixes.get(m[1]), m[3]), line: lineOf(m.index!), framework });
  }

  // Django : `path('orders/<int:pk>/', views.detail)` dans les urls.py.
  if (/\burlpatterns\b/.test(text)) {
    for (const m of text.matchAll(/\b(path|re_path|url)\s*\(\s*r?['"]([^'"]*)['"]\s*,\s*([^,)\s]+)/g)) {
      if (m[3].startsWith('include')) continue; // ponytail: le préfixe des urls incluses n'est pas propagé
      let route = m[2];
      if (m[1] !== 'path') route = route.replace(/^\^/, '').replace(/\$$/, '').replace(/\(\?P<(\w+)>[^)]*\)/g, '{$1}');
      out.push({ method: '*', path: normalizePath(route), line: lineOf(m.index!), framework: 'Django' });
    }
  }
  return out;
}

// ───────────────────────────── Java / Kotlin (Spring) ─────────────────────────────

/** Chemin d'une annotation : `("/x")`, `(value = "/x")`, `(path = {"/x"})`. */
const mappingPath = (args: string | undefined) =>
  args?.match(/\b(?:value|path)\s*=\s*[{[]?\s*"([^"]*)"/)?.[1] ?? args?.match(/^\s*[{[]?\s*"([^"]*)"/)?.[1];

function springEndpoints(raw: string): RawEndpoint[] {
  const text = blank(raw, 'c');
  if (!/@(?:Request|Get|Post|Put|Patch|Delete)Mapping\b/.test(text)) return [];
  const lineOf = lineFinder(text);
  const out: RawEndpoint[] = [];
  // Annotation de classe si la déclaration qui la suit (autres annotations ignorées) est une classe.
  const onClass = (end: number) => /\b(class|interface)\b/.test(text.slice(end, end + 400).replace(/@\w+(?:\s*\([^)]*\))?/g, ' ').split(/[{(;]/)[0]);
  const prefixes: { at: number; prefix: string }[] = [];
  for (const m of text.matchAll(/@(Request|Get|Post|Put|Patch|Delete)Mapping\b(?:\s*\(([^)]*)\))?/g)) {
    if (m[1] === 'Request' && onClass(m.index! + m[0].length)) {
      prefixes.push({ at: m.index!, prefix: mappingPath(m[2]) ?? '' });
      continue;
    }
    const prefix = prefixes.filter((c) => c.at < m.index!).pop()?.prefix;
    let methods = [m[1].toUpperCase()];
    if (m[1] === 'Request') {
      const list = [...(m[2] ?? '').matchAll(/RequestMethod\.(\w+)/g)].map((x) => x[1]);
      methods = list.length ? list : ['*'];
    }
    for (const method of methods) out.push({ method, path: join(prefix, mappingPath(m[2])), line: lineOf(m.index!), framework: 'Spring' });
  }
  return out;
}

// ───────────────────────────── Ruby (Rails) ─────────────────────────────

const RESOURCE_ACTIONS: [string, string, string][] = [
  ['index', 'GET', ''],
  ['create', 'POST', ''],
  ['new', 'GET', '/new'],
  ['show', 'GET', '/{id}'],
  ['edit', 'GET', '/{id}/edit'],
  ['update', 'PATCH', '/{id}'],
  ['destroy', 'DELETE', '/{id}'],
];

const symbols = (s: string | undefined) => [...(s ?? '').matchAll(/:(\w+)|['"](\w+)['"]/g)].map((x) => x[1] ?? x[2]);

function railsEndpoints(raw: string): RawEndpoint[] {
  const text = blank(raw, 'hash');
  const out: RawEndpoint[] = [];
  // Pile des blocs `do … end` : chaque bloc porte son préfixe (vide pour les blocs neutres).
  const stack: string[] = [];
  const prefix = () => stack.filter(Boolean).join('/');
  text.split('\n').forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line) return;
    const opens = /\bdo(\s*\|[^|]*\|)?$/.test(line);
    if (/^end\b/.test(line)) return void stack.pop();
    const push = (p: string) => opens && stack.push(p);

    let m: RegExpMatchArray | null;
    if ((m = line.match(/^namespace\s+:(\w+)/))) return void push(m[1]);
    if ((m = line.match(/^scope\s*\(?\s*(?:path:\s*)?['"]\/?([^'"]*)['"]/))) return void push(m[1]);
    if ((m = line.match(/^root\b/))) out.push({ method: 'GET', path: join(prefix()), line: i + 1, framework: 'Rails' });
    else if ((m = line.match(/^(resources|resource)\s+:(\w+)(.*)$/))) {
      const plural = m[1] === 'resources';
      const only = m[3].match(/\bonly:\s*(\[[^\]]*\]|:\w+)/)?.[1];
      const except = m[3].match(/\bexcept:\s*(\[[^\]]*\]|:\w+)/)?.[1];
      const base = join(prefix(), m[2]);
      for (const [action, method, suffix] of RESOURCE_ACTIONS) {
        if (!plural && action === 'index') continue;
        if (only && !symbols(only).includes(action)) continue;
        if (except && symbols(except).includes(action)) continue;
        out.push({ method, path: normalizePath(base + (plural ? suffix : suffix.replace('/{id}', ''))), line: i + 1, framework: 'Rails' });
      }
      // ponytail: singulier naïf pour le paramètre des ressources imbriquées (`orders` → `{order_id}`).
      return void push(plural ? `${m[2]}/{${m[2].replace(/s$/, '')}_id}` : m[2]);
    } else if ((m = line.match(/^(get|post|put|patch|delete|match)\s*\(?\s*['"]([^'"]+)['"]/))) {
      const via = m[1] === 'match' ? symbols(line.match(/\bvia:\s*(\[[^\]]*\]|:\w+)/)?.[1]).map((v) => v.toUpperCase()) : [m[1].toUpperCase()];
      for (const method of via.length ? via : ['*']) out.push({ method: method === 'ALL' ? '*' : method, path: join(prefix(), m[2]), line: i + 1, framework: 'Rails' });
    }
    push('');
  });
  return out;
}

// ───────────────────────────── Go ─────────────────────────────

function goEndpoints(raw: string): RawEndpoint[] {
  const text = blank(raw, 'c');
  const lineOf = lineFinder(text);
  const out: RawEndpoint[] = [];
  const framework = /"github\.com\/gin-gonic\/gin"/.test(raw) ? 'Gin'
    : /"github\.com\/labstack\/echo/.test(raw) ? 'Echo'
    : /"github\.com\/go-chi\/chi/.test(raw) ? 'chi'
    : /"github\.com\/gofiber\/fiber/.test(raw) ? 'Fiber'
    : /"github\.com\/gorilla\/mux"/.test(raw) ? 'gorilla/mux'
    : 'net/http';

  // Groupes (`v1 := r.Group("/v1")`) : préfixe par variable, chaînes de groupes comprises.
  const groups = new Map<string, string>();
  for (const m of text.matchAll(/\b(\w+)\s*:?=\s*(\w+)\.Group\(\s*"([^"]*)"/g)) groups.set(m[1], join(groups.get(m[2]), m[3]));

  for (const m of text.matchAll(/\b(\w+)\.(HandleFunc|Handle)\(\s*"([^"]+)"/g)) {
    const pattern = m[3].match(/^(?:([A-Z]+)\s+)?(\S+)$/); // Go 1.22 : "GET /orders/{id}"
    if (!pattern || !pattern[2].startsWith('/')) continue;
    out.push({ method: pattern[1] ?? '*', path: join(groups.get(m[1]), pattern[2]), line: lineOf(m.index!), framework: m[1] === 'http' ? 'net/http' : framework });
  }
  for (const m of text.matchAll(/\b(\w+)\.(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|Any|Get|Post|Put|Patch|Delete|Head|Options|All)\(\s*"(\/[^"]*)"/g)) {
    if (m[1] === 'http') continue; // http.Get("/…") : client
    const method = m[2] === 'Any' || m[2] === 'All' ? '*' : m[2].toUpperCase();
    out.push({ method, path: join(groups.get(m[1]), m[3]), line: lineOf(m.index!), framework });
  }
  return out;
}

// ───────────────────────────── Point d'entrée ─────────────────────────────

/** Endpoints déclarés dans un fichier, triés par ligne (les doublons méthode + chemin sont fusionnés). */
export function extractEndpoints(file: string, text: string | undefined): RawEndpoint[] {
  if (!text) return [];
  let list: RawEndpoint[] = [];
  try {
    switch (languageOf(file)) {
      case 'typescript':
      case 'javascript':
        list = jsEndpoints(file, text);
        break;
      case 'python':
        list = pyEndpoints(file, text);
        break;
      case 'java':
      case 'kotlin':
        list = springEndpoints(text);
        break;
      case 'ruby':
        list = /(^|\/)routes\.rb$/.test(file) || /Rails\.application\.routes\.draw/.test(text) ? railsEndpoints(text) : [];
        break;
      case 'go':
        list = goEndpoints(text);
        break;
    }
  } catch {
    return []; // contenu inattendu : on n'invente rien
  }
  const seen = new Set<string>();
  return list
    .filter((e) => (HTTP.includes(e.method) || e.method === '*' || e.method === 'WS') && !seen.has(`${e.method} ${e.path}`) && seen.add(`${e.method} ${e.path}`))
    .sort((a, b) => a.line - b.line || cmp(a.path, b.path) || cmp(a.method, b.method));
}
