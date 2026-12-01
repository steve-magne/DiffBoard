import picomatch from 'picomatch';
import YAML from 'yaml';
import { detectMap, escapeGlob } from './detect.js';
import { tr } from '../i18n.js';

// Cartographie (`.diffboard/map.yml`) et configuration (`.diffboard/config.yml`) du projet.
// La cartographie est initialisée une fois (`diffboard init`), enrichie par un humain ou un agent,
// puis versionnée : chaque rapport de PR la lit sans jamais appeler de LLM.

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
  /** Id de couche ou de module. */
  from: string;
  to: string;
  /** false (défaut) : dépendance interdite. */
  allow?: boolean;
  reason?: string;
}

export interface ProjectMap {
  version: 1;
  project: { name: string; description?: string };
  layers: MapLayer[];
  modules: MapModule[];
  rules: MapRule[];
  /** Globs de zones critiques (auth, paiement…) : augmentent le risque. */
  critical: string[];
}

export interface Viewport {
  name: string;
  width: number;
  height: number;
}

export interface UiCaptureConfig {
  /** URL de l'application démarrée (ex. http://localhost:3000). */
  baseUrl?: string;
  /** Routes à capturer. Par défaut : routes détectées impactées par la PR. */
  routes?: string[];
  /** Valeurs d'exemple pour les segments dynamiques : { id: '1', slug: 'demo' }. */
  params?: Record<string, string>;
  viewports: Viewport[];
  /** Seuil pixelmatch (0..1) : sensibilité par pixel. */
  threshold: number;
  waitUntil: 'load' | 'domcontentloaded' | 'networkidle';
  /** Délai additionnel avant capture (ms). */
  delay: number;
  /** Sélecteurs CSS masqués avant capture (contenu dynamique : horloges, avatars…). */
  mask: string[];
  fullPage: boolean;
  maxRoutes: number;
}

export interface Config {
  base?: string;
  /** Langue du rapport et du commentaire. */
  lang?: 'fr' | 'en';
  /** Fichiers exclus du rapport. */
  ignore: string[];
  /** Fichiers à traiter comme générés (survolables). */
  generated: string[];
  /** Globs sensibles supplémentaires pour le spectre sécurité. */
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
  if (!raw || typeof raw !== 'object') throw new Error(`${MAP_FILE} : contenu invalide`);
  const modules: MapModule[] = (raw.modules ?? []).map((m: any, i: number) => {
    if (!m?.id) throw new Error(`${MAP_FILE} : le module n°${i + 1} n'a pas d'id`);
    const paths = [m.paths ?? m.path ?? []].flat().map(String);
    if (!paths.length) throw new Error(`${MAP_FILE} : le module « ${m.id} » n'a aucun chemin (paths)`);
    return { ...m, id: String(m.id), name: String(m.name ?? m.id), paths };
  });
  const ids = new Set<string>();
  for (const m of modules) {
    if (ids.has(m.id)) throw new Error(`${MAP_FILE} : id de module en double « ${m.id} »`);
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
  /** `file` : cartographie versionnée ; `auto` : détectée à la volée (aucun `diffboard init`). */
  mapSource: 'file' | 'auto';
}

export function loadProject(paths: string[], read: (p: string) => string | undefined): LoadedProject {
  const config = parseConfig(read(CONFIG_FILE));
  const mapText = read(MAP_FILE);
  if (mapText) return { map: validateMap(YAML.parse(mapText)), config, mapSource: 'file' };
  return { map: detectMap(paths, read), config, mapSource: 'auto' };
}

/** Préfixe statique d'un glob : plus il est long, plus le module est spécifique. */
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
      // `src/api` (sans joker) couvre tout le répertoire ; ce chemin littéral est échappé pour que `app/(groupe)`
      // ou `app/[param]` ne soient pas lus comme un groupe ou une classe (sauf s'il est déjà échappé).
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
 * Fusionne `.claude/skills` dans `.agents/skills.json` pour qu'Antigravity partage la skill `diffboard-map`
 * installée pour Claude Code sans dupliquer `SKILL.md` ni écraser les entrées existantes.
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
