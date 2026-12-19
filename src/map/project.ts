import picomatch from 'picomatch';
import YAML from 'yaml';
import { detectMap, escapeGlob } from './detect.js';
import { tr } from '../i18n.js';

// Project map (`.diffboard/map.yml`) and configuration (`.diffboard/config.yml`).
// The map is initialized once (`diffboard init`), enriched by a human or an agent,
// then versioned: every PR report reads it without ever calling an LLM.

export const MAP_FILE = '.diffboard/map.yml';
export const CONFIG_FILE = '.diffboard/config.yml';
export const CLAUDE_SKILL_FILE = '.claude/skills/diffboard-map/SKILL.md';
export const AGENTS_SKILLS_FILE = '.agents/skills.json';

export interface MapLayer {
  id: string;
  name: string;
  description?: string;
}

export interface MapModule {
  id: string;
  name: string;
  layer?: string;
  paths: string[];
  description?: string;
  owners?: string[];
  critical?: boolean;
}

export interface MapRule {
  /** Layer or module id. */
  from: string;
  to: string;
  /** false (default): forbidden dependency. */
  allow?: boolean;
  reason?: string;
}

export interface ProjectMap {
  version: 1;
  project: { name: string; description?: string };
  layers: MapLayer[];
  modules: MapModule[];
  rules: MapRule[];
  /** Globs of critical areas (auth, payment…): raise the risk. */
  critical: string[];
}

export interface Viewport {
  name: string;
  width: number;
  height: number;
}

export interface UiCaptureConfig {
  /** URL of the running application (e.g. http://localhost:3000). */
  baseUrl?: string;
  /** Routes to capture. Default: detected routes impacted by the PR. */
  routes?: string[];
  /** Sample values for dynamic segments: { id: '1', slug: 'demo' }. */
  params?: Record<string, string>;
  viewports: Viewport[];
  /** pixelmatch threshold (0..1): per-pixel sensitivity. */
  threshold: number;
  waitUntil: 'load' | 'domcontentloaded' | 'networkidle';
  /** Additional delay before capture (ms). */
  delay: number;
  /** CSS selectors masked before capture (dynamic content: clocks, avatars…). */
  mask: string[];
  fullPage: boolean;
  maxRoutes: number;
}

export interface Config {
  base?: string;
  /** Language of the report and the comment. */
  lang?: 'fr' | 'en';
  /** Files excluded from the report. */
  ignore: string[];
  /** Files to treat as generated (skimmable). */
  generated: string[];
  /** Additional sensitive globs for the security spectrum. */
  sensitive: string[];
  ui: UiCaptureConfig;
  risk: { thresholds: { medium: number; high: number; critical: number } };
  limits: { maxDiffLinesPerFile: number; maxDiffLines: number };
  review: { linesPerMinute: number };
}

export const DEFAULT_CONFIG: Config = {
  ignore: [],
  generated: [],
  sensitive: [],
  ui: {
    viewports: [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'mobile', width: 390, height: 844 },
    ],
    threshold: 0.1,
    waitUntil: 'networkidle',
    delay: 300,
    mask: [],
    fullPage: true,
    maxRoutes: 20,
  },
  risk: { thresholds: { medium: 20, high: 45, critical: 70 } },
  limits: { maxDiffLinesPerFile: 2500, maxDiffLines: 60000 },
  review: { linesPerMinute: 25 },
};

function deepMerge<T>(base: T, override: any): T {
  if (override === undefined || override === null) return base;
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return override as T;
  const out: any = { ...base };
  for (const [k, v] of Object.entries(override)) out[k] = k in out ? deepMerge(out[k], v) : v;
  return out;
}

export function parseConfig(text: string | undefined): Config {
  return deepMerge(DEFAULT_CONFIG, text ? YAML.parse(text) : undefined);
}

export function validateMap(raw: any): ProjectMap {
  if (!raw || typeof raw !== 'object') throw new Error(tr(`${MAP_FILE} : contenu invalide`, `${MAP_FILE}: invalid content`));
  const modules: MapModule[] = (raw.modules ?? []).map((m: any, i: number) => {
    if (!m?.id) throw new Error(tr(`${MAP_FILE} : le module n°${i + 1} n'a pas d'id`, `${MAP_FILE}: module #${i + 1} has no id`));
    const paths = [m.paths ?? m.path ?? []].flat().map(String);
    if (!paths.length) throw new Error(tr(`${MAP_FILE} : le module « ${m.id} » n'a aucun chemin (paths)`, `${MAP_FILE}: module “${m.id}” has no path (paths)`));
    return { ...m, id: String(m.id), name: String(m.name ?? m.id), paths };
  });
  const ids = new Set<string>();
  for (const m of modules) {
    if (ids.has(m.id)) throw new Error(tr(`${MAP_FILE} : id de module en double « ${m.id} »`, `${MAP_FILE}: duplicate module id “${m.id}”`));
    ids.add(m.id);
  }
  return {
    version: 1,
    project: { name: String(raw.project?.name ?? tr('projet', 'project')), description: raw.project?.description },
    layers: (raw.layers ?? []).map((l: any) => ({ id: String(l.id), name: String(l.name ?? l.id), description: l.description })),
    modules,
    rules: (raw.rules ?? []).map((r: any) => ({ ...r, from: String(r.from), to: String(r.to) })),
    critical: [raw.critical ?? []].flat().map(String),
  };
}

export interface LoadedProject {
  map: ProjectMap;
  config: Config;
  /** `file`: versioned map; `auto`: detected on the fly (no `diffboard init`). */
  mapSource: 'file' | 'auto';
}

export function loadProject(paths: string[], read: (p: string) => string | undefined): LoadedProject {
  const config = parseConfig(read(CONFIG_FILE));
  const mapText = read(MAP_FILE);
  if (mapText) return { map: validateMap(YAML.parse(mapText)), config, mapSource: 'file' };
  return { map: detectMap(paths, read), config, mapSource: 'auto' };
}

/** Static prefix of a glob: the longer it is, the more specific the module. */
function specificity(glob: string): number {
  const { base } = picomatch.scan(glob);
  return base.length * 10 + (glob.includes('*') ? 0 : 5);
}

export const UNMAPPED_PREFIX = '~';

export function createModuleResolver(map: ProjectMap) {
  const compiled = map.modules.map((m, index) => ({
    id: m.id,
    index,
    tests: m.paths.map((g) => {
      // `src/api` (without wildcard) covers the whole directory; this literal path is escaped so that `app/(group)`
      // or `app/[param]` are not read as a group or a class (unless already escaped).
      if (/(^|[^\\])[*?{]/.test(g)) return { match: picomatch(g, { dot: true }), weight: specificity(g) };
      const dir = g.includes('\\') ? g.replace(/\/$/, '') : escapeGlob(g.replace(/\/$/, ''));
      return { match: picomatch([dir, `${dir}/**`], { dot: true }), weight: specificity(dir) };
    }),
  }));
  const cache = new Map<string, string>();
  return function moduleOf(file: string): string {
    let hit = cache.get(file);
    if (hit) return hit;
    let best: { id: string; weight: number; index: number } | undefined;
    for (const m of compiled) {
      for (const t of m.tests) {
        if (!t.match(file)) continue;
        if (!best || t.weight > best.weight || (t.weight === best.weight && m.index < best.index)) best = { id: m.id, weight: t.weight, index: m.index };
      }
    }
    hit = best?.id ?? UNMAPPED_PREFIX + (file.includes('/') ? file.split('/')[0] : '(racine)');
    cache.set(file, hit);
    return hit;
  };
}

/**
  * Merges `.claude/skills` into `.agents/skills.json` so Antigravity shares the `diffboard-map` skill
  * installed for Claude Code without duplicating `SKILL.md` nor overwriting existing entries.
 */
export function mergeAgentsSkillsConfig(raw: string | undefined, force?: boolean): { text: string; changed: boolean } {
  const fresh = () => ({ text: `${JSON.stringify({ entries: [{ path: '.claude/skills' }] }, null, 2)}\n`, changed: true });
  if (raw === undefined) return fresh();
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return force ? fresh() : { text: raw, changed: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return force ? fresh() : { text: raw, changed: false };
  const entries: any[] = Array.isArray(parsed.entries) ? parsed.entries : [];
  const norm = (p: unknown) => (typeof p === 'string' ? p.replace(/^\.\//, '').replace(/\/+$/, '') : '');
  const existing = entries.find((e) => e && typeof e === 'object' && norm(e.path) === '.claude/skills');
  if (existing) {
    const excluded = Array.isArray(existing.exclude) && existing.exclude.includes('diffboard-map');
    const filteredOut = Array.isArray(existing.include_only) && !existing.include_only.includes('diffboard-map');
    if (!excluded && !filteredOut) return { text: raw, changed: false };
    if (excluded) existing.exclude = existing.exclude.filter((x: unknown) => x !== 'diffboard-map');
    if (filteredOut) existing.include_only = [...existing.include_only, 'diffboard-map'];
    return { text: `${JSON.stringify({ ...parsed, entries }, null, 2)}\n`, changed: true };
  }
  return { text: `${JSON.stringify({ ...parsed, entries: [...entries, { path: '.claude/skills' }] }, null, 2)}\n`, changed: true };
}
