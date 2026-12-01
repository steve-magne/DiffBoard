import path from 'node:path/posix';
import picomatch from 'picomatch';
import YAML from 'yaml';
import { cmp } from '../analyzers/util.js';
import { isBuildOutput, isCode, packageRoots } from '../classify.js';
import { parseJsonc } from '../graph/imports.js';
import type { MapLayer, MapModule, ProjectMap } from './project.js';
import { tr } from '../i18n.js';

// Détection déterministe d'une cartographie initiale à partir de l'arborescence et des manifestes.
// Elle sert à `diffboard init` et de repli quand aucune `.diffboard/map.yml` n'existe.

export const defaultLayers = (): MapLayer[] => [
  { id: 'ui', name: tr('Interface', 'UI'), description: tr('Pages, composants, styles', 'Pages, components, styles') },
  { id: 'api', name: 'API', description: tr('Routes, contrôleurs, résolveurs', 'Routes, controllers, resolvers') },
  { id: 'domain', name: tr('Domaine', 'Domain'), description: tr('Logique métier, services', 'Business logic, services') },
  { id: 'data', name: tr('Données', 'Data'), description: tr('Modèles, accès BD, migrations', 'Models, database access, migrations') },
  { id: 'shared', name: tr('Partagé', 'Shared'), description: tr('Utilitaires, types, librairies internes', 'Utilities, types, internal libraries') },
  { id: 'infra', name: 'Infra & config', description: tr('CI/CD, déploiement, configuration', 'CI/CD, deployment, configuration') },
  { id: 'tests', name: 'Tests', description: tr('Tests et fixtures', 'Tests and fixtures') },
  { id: 'docs', name: 'Documentation' },
];

const LAYER_KEYWORDS: [string, RegExp][] = [
  ['tests', /^(tests?|__tests__|e2e|spec|specs|cypress|playwright|integration|fixtures|testdata)$/],
  ['docs', /^(docs?|documentation|wiki|adr|rfcs?|skills?|\.claude|\.agents?)$/],
  ['infra', /^(\.github|\.circleci|\.gitlab|ci|infra|infrastructure|deploy|deployment|k8s|kubernetes|helm|charts|terraform|pulumi|docker|ansible|ops|devops|config|configs|scripts|tools|tooling|bin|\.husky)$/],
  ['data', /^(db|database|databases|models?|entities|entity|repositor(y|ies)|prisma|migrations?|schemas?|dal|persistence|storage|stores?|dao|orm|drizzle|sql|seeds?)$/],
  ['api', /^(api|apis|routes?|routers?|controllers?|handlers?|endpoints?|resolvers?|graphql|rest|server|http|rpc|grpc|trpc|middlewares?|backend)$/],
  ['ui', /^(components?|ui|pages|views?|screens?|layouts?|app|frontend|client|web|widgets?|styles?|theme|themes|public|assets|templates?|hooks|containers|design-system|icons|stories)$/],
  ['domain', /^(services?|domain|core|usecases|use-cases|business|features?|modules?|logic|workers?|jobs|tasks|engine|lib\/core)$/],
  ['shared', /^(utils?|lib|libs|helpers?|common|shared|types|typings|constants|packages|internal|pkg|kit|sdk)$/],
];

const CRITICAL_KEYWORDS = /(^|[-_/])(auth|authn|authz|login|session|sessions|security|permissions?|acl|rbac|iam|oauth|sso|payments?|billing|checkout|stripe|invoices?|crypto|secrets?|vault|wallet)($|[-_/])/i;

const EXCLUDED = /(^|\/)(node_modules|vendor|\.git|\.diffboard|\.idea|\.vscode|\.next|\.turbo|\.cache)(\/|$)/;

/** Chemins écartés de la détection : dépendances, outils, et dossiers de build à la racine du dépôt ou d'un paquet. */
function excluder(paths: string[]): (p: string) => boolean {
  const roots = new Set(packageRoots(paths));
  return (p) => EXCLUDED.test(p) || isBuildOutput(p, roots);
}
const CONTAINERS = new Set(['src', 'lib', 'app', 'source', 'sources', 'internal', 'pkg', 'main', 'java', 'kotlin', 'packages', 'apps', 'services', 'modules']);

export function guessLayer(dir: string): string {
  const segs = dir.split('/').filter(Boolean).reverse();
  for (const seg of segs) {
    const s = seg.toLowerCase();
    for (const [layer, re] of LAYER_KEYWORDS) if (re.test(s)) return layer;
  }
  return 'domain';
}

/** Échappe les métacaractères picomatch d'un chemin littéral : `app/(groupe)`, `app/[param]`, `app/@slot`. */
export function escapeGlob(p: string): string {
  return p.replace(/[()[\]{}*?!+@]/g, '\\$&');
}

function slug(dir: string): string {
  return dir.toLowerCase().replace(/^\.+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'root';
}

function humanize(seg: string): string {
  const s = seg.replace(/^\.+/, '').replace(/[-_]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Répertoires des paquets d'un monorepo (npm/yarn/pnpm workspaces, lerna, go.work, cargo). */
export function detectWorkspaces(paths: string[], read: (p: string) => string | undefined): string[] {
  const excluded = excluder(paths);
  const patterns: string[] = [];
  const pkg = parseJsonc(read('package.json'));
  if (pkg?.workspaces) patterns.push(...[Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces.packages ?? []].flat());
  const pnpm = read('pnpm-workspace.yaml');
  if (pnpm) patterns.push(...(YAML.parse(pnpm)?.packages ?? []));
  const lerna = parseJsonc(read('lerna.json'));
  if (lerna?.packages) patterns.push(...lerna.packages);
  const gowork = read('go.work');
  if (gowork) for (const m of gowork.matchAll(/^\s*(?:use\s+)?(\.\/[\w./-]+)\s*$/gm)) patterns.push(m[1].replace(/^\.\//, ''));
  const cargo = read('Cargo.toml');
  const members = cargo?.match(/\[workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]/);
  if (members) patterns.push(...[...members[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  const positive = patterns.filter((p) => !p.startsWith('!')).map((p) => p.replace(/^\.\//, '').replace(/\/$/, ''));
  if (!positive.length) return [];

  const manifestDirs = new Set(
    paths
      .filter((p) => /(^|\/)(package\.json|Cargo\.toml|go\.mod|pyproject\.toml)$/.test(p) && !excluded(p))
      .map((p) => path.dirname(p))
      .filter((d) => d !== '.'),
  );
  const match = picomatch(positive);
  return [...manifestDirs].filter((d) => match(d)).sort();
}

interface Candidate {
  dir: string;
  files: number;
  unit?: string;
}

function childDirs(files: string[], dir: string): Map<string, string[]> {
  const prefix = dir ? `${dir}/` : '';
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const rest = f.slice(prefix.length);
    const i = rest.indexOf('/');
    const key = i < 0 ? '' : prefix + rest.slice(0, i);
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push(f);
  }
  return groups;
}

function splitUnit(dir: string, files: string[], totalCode: number, depth = 0): Candidate[] {
  const groups = childDirs(files, dir);
  const out: Candidate[] = [];
  for (const [child, list] of [...groups].sort(([a], [b]) => cmp(a, b))) {
    if (child === '') {
      if (list.length) out.push({ dir: dir, files: list.length });
      continue;
    }
    const seg = path.basename(child);
    const code = list.filter(isCode).length;
    const sub = [...childDirs(list, child).keys()].filter((k) => k !== '');
    const codeSubdirs = sub.filter((s) => list.some((f) => f.startsWith(s + '/') && isCode(f))).length;
    const isContainer = CONTAINERS.has(seg.toLowerCase()) && codeSubdirs >= 2;
    const isHuge = depth < 2 && code > 60 && code > totalCode * 0.35 && codeSubdirs >= 3;
    if ((isContainer || isHuge) && depth < 3) out.push(...splitUnit(child, list, totalCode, depth + 1));
    else out.push({ dir: child, files: list.length });
  }
  return out;
}

export function detectMap(allPaths: string[], read: (p: string) => string | undefined): ProjectMap {
  const excluded = excluder(allPaths);
  const paths = allPaths.filter((p) => !excluded(p)).sort();
  const units = detectWorkspaces(paths, read);
  const candidates: Candidate[] = [];

  const unitOf = (f: string) => units.filter((u) => f.startsWith(u + '/')).sort((a, b) => b.length - a.length)[0];
  const byUnit = new Map<string, string[]>();
  for (const f of paths) {
    const u = unitOf(f) ?? '';
    let list = byUnit.get(u);
    if (!list) byUnit.set(u, (list = []));
    list.push(f);
  }
  for (const [unit, files] of [...byUnit].sort(([a], [b]) => cmp(a, b))) {
    const totalCode = files.filter(isCode).length;
    if (unit && totalCode < 40) {
      candidates.push({ dir: unit, files: files.length, unit });
      continue;
    }
    for (const c of splitUnit(unit, files, Math.max(totalCode, 1))) candidates.push({ ...c, unit: unit || undefined });
  }

  const pkgName = parseJsonc(read('package.json'))?.name;
  const usedIds = new Set<string>();
  const modules: MapModule[] = candidates.map((c) => {
    const isUnitRoot = c.dir === (c.unit ?? '');
    let id = slug(c.dir || 'root');
    for (let n = 2; usedIds.has(id); n++) id = `${slug(c.dir || 'root')}-${n}`;
    usedIds.add(id);
    const unitName = c.unit ? path.basename(c.unit) : '';
    const seg = c.dir ? path.basename(c.dir) : '';
    const name = !c.dir
      ? tr('Fichiers racine', 'Root files')
      : isUnitRoot
        ? humanize(unitName)
        : c.unit
          ? `${humanize(unitName)} · ${seg}`
          : humanize(c.dir.split('/').filter((s) => !CONTAINERS.has(s)).join(' / ') || seg);
    const layer = !c.dir ? 'infra' : guessLayer(isUnitRoot ? c.dir : c.dir.slice((c.unit ? c.unit.length + 1 : 0)) || c.dir);
    const mod: MapModule = {
      id,
      name,
      layer,
      // Fichiers directs d'un répertoire contenant des sous-modules : on ne couvre que ce niveau.
      paths: [isUnitRoot && candidates.some((o) => o !== c && o.dir.startsWith(c.dir ? c.dir + '/' : '')) ? (c.dir ? `${escapeGlob(c.dir)}/*` : '*') : `${escapeGlob(c.dir)}/**`],
      description: '',
    };
    if (CRITICAL_KEYWORDS.test(c.dir)) mod.critical = true;
    return mod;
  });

  const usedLayers = new Set(modules.map((m) => m.layer));
  return {
    version: 1,
    project: { name: typeof pkgName === 'string' ? pkgName : tr('projet', 'project') },
    layers: defaultLayers().filter((l) => usedLayers.has(l.id)),
    modules,
    rules: [],
    critical: [],
  };
}

export interface StackInfo {
  languages: { name: string; files: number }[];
  frameworks: string[];
  databases: string[];
  apis: string[];
}

export function detectStack(paths: string[], read: (p: string) => string | undefined): StackInfo {
  const excluded = excluder(paths);
  const pkgDeps = new Set<string>();
  for (const p of paths.filter((p) => p.endsWith('package.json') && !excluded(p))) {
    const pkg = parseJsonc(read(p));
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) Object.keys(pkg?.[k] ?? {}).forEach((d) => pkgDeps.add(d));
  }
  const has = (re: RegExp) => paths.some((p) => re.test(p));
  const text = (p: string) => read(p) ?? '';
  const pyDeps = paths.filter((p) => /(requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/.test(p)).map(text).join('\n').toLowerCase();

  const frameworks = [
    ['next', 'Next.js'], ['nuxt', 'Nuxt'], ['@sveltejs/kit', 'SvelteKit'], ['@remix-run/react', 'Remix'], ['astro', 'Astro'],
    ['@angular/core', 'Angular'], ['vue', 'Vue'], ['react', 'React'], ['preact', 'Preact'], ['svelte', 'Svelte'], ['solid-js', 'Solid'],
    ['express', 'Express'], ['fastify', 'Fastify'], ['@nestjs/core', 'NestJS'], ['hono', 'Hono'], ['koa', 'Koa'],
  ].filter(([d]) => pkgDeps.has(d)).map(([, n]) => n);
  if (/\bdjango\b/.test(pyDeps)) frameworks.push('Django');
  if (/\bfastapi\b/.test(pyDeps)) frameworks.push('FastAPI');
  if (/\bflask\b/.test(pyDeps)) frameworks.push('Flask');
  if (has(/(^|\/)Gemfile$/) && /rails/.test(text('Gemfile'))) frameworks.push('Rails');
  if (paths.some((p) => /(pom\.xml|build\.gradle(\.kts)?)$/.test(p) && /spring-boot/.test(text(p)))) frameworks.push('Spring Boot');
  if (has(/(^|\/)artisan$/)) frameworks.push('Laravel');
  const goMods = paths.filter((p) => p.endsWith('go.mod')).map(text).join('\n');
  for (const [mod, name] of [['gin-gonic/gin', 'Gin'], ['labstack/echo', 'Echo'], ['gofiber/fiber', 'Fiber'], ['go-chi/chi', 'chi']]) if (goMods.includes(`github.com/${mod}`)) frameworks.push(name);

  const databases: string[] = [];
  if (has(/\.prisma$/) || pkgDeps.has('prisma')) databases.push('Prisma');
  if (pkgDeps.has('drizzle-orm')) databases.push('Drizzle');
  if (pkgDeps.has('typeorm')) databases.push('TypeORM');
  if (pkgDeps.has('sequelize')) databases.push('Sequelize');
  if (pkgDeps.has('knex')) databases.push('Knex');
  if (pkgDeps.has('mongoose')) databases.push('Mongoose');
  if (has(/(^|\/)db\/migrate\//)) databases.push('ActiveRecord');
  if (has(/\/migrations\/\d{4}_[^/]+\.py$/)) databases.push('Django ORM');
  if (has(/(^|\/)alembic\//)) databases.push('Alembic');
  if (has(/\.sql$/)) databases.push('SQL');

  const apis: string[] = [];
  if (has(/(^|\/)(openapi|swagger)[^/]*\.(ya?ml|json)$/)) apis.push('OpenAPI');
  if (has(/\.(graphql|gql)$/)) apis.push('GraphQL');
  if (has(/\.proto$/)) apis.push('gRPC / Protobuf');

  const counts = new Map<string, number>();
  for (const p of paths) {
    if (!isCode(p) || excluded(p)) continue;
    const ext = path.extname(p).slice(1) || path.basename(p);
    counts.set(ext, (counts.get(ext) ?? 0) + 1);
  }
  const languages = [...counts].map(([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files || cmp(a.name, b.name)).slice(0, 8);
  return { languages, frameworks, databases, apis };
}

/** Sérialise la cartographie en YAML commenté (prêt à être enrichi par un humain ou un agent). */
export function renderMapYaml(map: ProjectMap, stack?: StackInfo): string {
  const header = [
    '# ─────────────────────────────────────────────────────────────────────────────',
    ...tr(
      `# DiffBoard — cartographie du projet
#
# Générée par \`diffboard init\`, à enrichir puis versionner. Chaque rapport de PR la lit
# de façon déterministe (aucun appel à un LLM). Vous pouvez la compléter à la main ou
# demander à un agent de le faire une fois (voir skills/diffboard-map/SKILL.md).
#
# - modules[].paths : globs (picomatch). Le glob le plus spécifique gagne.
# - modules[].layer : id d'une couche ci-dessous.
# - modules[].critical : zone critique (auth, paiement…) → risque accru.
# - rules : dépendances interdites entre couches ou modules, ex. :
#     - { from: ui, to: data, reason: "L'UI passe par l'API" }
#     - { from: domain, to: ui, reason: "Le domaine ne dépend pas de l'interface" }`,
      `# DiffBoard — project map
#
# Generated by \`diffboard init\`, to be enriched then committed. Every PR report reads it
# deterministically (no LLM call). You can complete it by hand or ask an agent
# to do it once (see skills/diffboard-map/SKILL.md).
#
# - modules[].paths: globs (picomatch). The most specific glob wins.
# - modules[].layer: id of a layer below.
# - modules[].critical: critical area (auth, payments…) → higher risk.
# - rules: forbidden dependencies between layers or modules, e.g.:
#     - { from: ui, to: data, reason: "The UI goes through the API" }
#     - { from: domain, to: ui, reason: "The domain does not depend on the UI" }`,
    ).split('\n'),
    ...(stack
      ? [
          '#',
          `# ${tr('Stack détectée :', 'Detected stack:')} ${[...stack.frameworks, ...stack.databases, ...stack.apis].join(', ') || '—'}`,
          `# ${tr('Langages :', 'Languages:')} ${stack.languages.map((l) => `${l.name} (${l.files})`).join(', ') || '—'}`,
        ]
      : []),
    '# ─────────────────────────────────────────────────────────────────────────────',
    '',
  ].join('\n');
  const doc = {
    version: map.version,
    project: map.project,
    layers: map.layers,
    modules: map.modules.map((m) => {
      const out: Record<string, unknown> = { id: m.id, name: m.name, layer: m.layer, paths: m.paths, description: m.description ?? '' };
      if (m.owners?.length) out.owners = m.owners;
      if (m.critical) out.critical = true;
      return out;
    }),
    rules: map.rules,
    critical: map.critical,
  };
  return header + YAML.stringify(doc, { lineWidth: 120 });
}
