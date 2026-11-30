// Spectre « Infra & config » : CI/CD, conteneurs, Kubernetes/Helm, Terraform, variables
// d'environnement et fichiers de configuration. Chaque fichier modifié est résumé en « faits »
// courts et vérifiables (avant → après), calculés par lecture YAML/JSON ou par regex : aucun LLM.
// Les problèmes de sécurité (USER root, pull_request_target…) relèvent du spectre sécurité.

import YAML from 'yaml';
import { isCode } from '../classify.js';
import type { AnalysisContext } from '../context.js';
import { addedLines } from '../diff.js';
import { parseJsonc } from '../graph/imports.js';
import type { EnvVarChange, FileChange, Finding, InfraCategory, InfraItem, InfraResult } from '../types/index.js';
import { isEnvFile, isEnvTemplate, redact } from './security.js';
import { cmp, finding, uniqueFindings } from './util.js';
import { tr } from '../i18n.js';

export { isEnvFile, isEnvTemplate };

const MAX_FACTS = 20;
const MAX_VALUE = 60;

type Obj = Record<string, any>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

// ───────────────────────────── utilitaires de faits ─────────────────────────────

/**
 * Clé dont la valeur ne doit jamais apparaître dans un fait : mots de passe, jetons, `_authToken` (.npmrc),
 * `signing_key` / `hmacKey` (.tfvars, YAML), DSN, chaînes de connexion. `key` seul (clé de cache) reste lisible.
 */
const SECRET_KEY = /pass(word|wd)?|secret|token|api[_-]?key|private[_-]?key|credential|auth(?!ors?\b)|dsn|connection[_-]?strings?|[^.\s[][_-]?key$/i;

function short(v: unknown): string {
  const s = typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v) ?? String(v);
  // Un jeton collé dans une commande ou une valeur de config n'est jamais recopié en clair.
  const one = redact(s.replace(/\s+/g, ' ').trim());
  if (!one) return '""';
  return one.length > MAX_VALUE ? `${one.slice(0, MAX_VALUE - 1)}…` : one;
}

const blank = (v: unknown) => v === undefined || v === null || v === '';

/** « label : avant → après », « label : après (ajouté) » ou « label : avant → (retiré) ». */
function change(label: string, before: unknown, after: unknown): string | undefined {
  const b = blank(before) ? undefined : short(before);
  const a = blank(after) ? undefined : short(after);
  if (b === a) return undefined;
  if (b === undefined) return tr(`${label} : ${a} (ajouté)`, `${label}: ${a} (added)`);
  if (a === undefined) return tr(`${label} : ${b} → (retiré)`, `${label}: ${b} → (removed)`);
  return tr(`${label} : ${b} → ${a}`, `${label}: ${b} → ${a}`);
}

/** Différence d'ensembles en conservant l'ordre d'apparition (déterministe). */
function setDiff<T>(before: Iterable<T>, after: Iterable<T>): { added: T[]; removed: T[] } {
  const b = new Set(before);
  const a = new Set(after);
  return { added: [...a].filter((x) => !b.has(x)), removed: [...b].filter((x) => !a.has(x)) };
}

/** Différence de multiensembles (étapes de CI en double, etc.). */
function bagDiff(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const count = new Map<string, number>();
  for (const x of before) count.set(x, (count.get(x) ?? 0) + 1);
  const added: string[] = [];
  for (const x of after) {
    const n = count.get(x) ?? 0;
    if (n > 0) count.set(x, n - 1);
    else added.push(x);
  }
  const removed: string[] = [];
  for (const x of before) {
    const n = count.get(x) ?? 0;
    if (n > 0) {
      removed.push(x);
      count.set(x, n - 1);
    }
  }
  return { added, removed };
}

function lineOf(text: string | undefined, test: RegExp | string): number | undefined {
  if (!text) return undefined;
  const lines = text.split('\n');
  const i = lines.findIndex((l) => (typeof test === 'string' ? l.includes(test) : test.test(l)));
  return i >= 0 ? i + 1 : undefined;
}

const firstLine = (s: unknown) => String(s ?? '').trim().split('\n')[0].trim();

/** Aplatissement déterministe d'un objet JSON/YAML en chemins de clés → valeur affichable. */
function flatten(v: unknown, prefix = '', out = new Map<string, string>(), depth = 0): Map<string, string> {
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== 'object')) out.set(prefix || '(racine)', v.map((x) => String(x)).join(', ') || '[]');
    else v.forEach((x, i) => flatten(x, `${prefix}[${i}]`, out, depth + 1));
  } else if (v && typeof v === 'object' && depth < 12) {
    const entries = Object.entries(v);
    if (!entries.length && prefix) out.set(prefix, '{}');
    for (const [k, x] of entries) flatten(x, prefix ? `${prefix}.${k}` : k, out, depth + 1);
  } else if (v !== undefined) {
    out.set(prefix || '(racine)', v === null ? 'null' : String(v));
  }
  return out;
}

function mapFacts(
  before: Map<string, string>,
  after: Map<string, string>,
  label: (k: string) => string = (k) => k,
  secret: (k: string) => boolean = (k) => SECRET_KEY.test(k),
): string[] {
  const facts: string[] = [];
  for (const k of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    let b = before.get(k);
    let a = after.get(k);
    if (b === a) continue;
    if (secret(k)) {
      // Jamais de valeur sensible dans les faits.
      if (b !== undefined) b = '••••';
      if (a !== undefined) a = '••••';
    }
    if (b === undefined) facts.push(tr(`${label(k)} : ${short(a)} (ajouté)`, `${label(k)}: ${short(a)} (added)`));
    else if (a === undefined) facts.push(tr(`${label(k)} : ${short(b)} (retiré)`, `${label(k)}: ${short(b)} (removed)`));
    else facts.push(tr(`${label(k)} : ${short(b)} → ${short(a)}`, `${label(k)}: ${short(b)} → ${short(a)}`));
  }
  return facts;
}

/** Repli : lignes ajoutées / retirées (fichiers ligne à ligne : .gitignore, CODEOWNERS…). */
function lineFacts(before: string | undefined, after: string | undefined, noun: [string, string] = ['Ligne', 'Line'], max = 10): string[] {
  const norm = (t?: string) => (t ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const { added, removed } = setDiff(norm(before), norm(after));
  const facts = [...added.map((l) => tr(`${noun[0]} ajoutée : ${short(l)}`, `${noun[1]} added: ${short(l)}`)), ...removed.map((l) => tr(`${noun[0]} retirée : ${short(l)}`, `${noun[1]} removed: ${short(l)}`))];
  return facts.length > max ? [...facts.slice(0, max - 1), tr(`… et ${facts.length - max + 1} autres lignes`, `… and ${facts.length - max + 1} more lines`)] : facts;
}

function parseYaml(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return YAML.parse(text, { uniqueKeys: false, maxAliasCount: 100 });
  } catch {
    return undefined;
  }
}

function parseYamlAll(text: string | undefined): unknown[] {
  if (text === undefined) return [];
  try {
    const docs = YAML.parseAllDocuments(text, { uniqueKeys: false });
    return docs.filter((d) => !d.errors.length).map((d) => d.toJS({ maxAliasCount: 100 }));
  } catch {
    return [];
  }
}

/**
 * TOML / INI / .properties : `[section]` + `clé = valeur`. `eqOnly` : seul `=` sépare (.npmrc, dont les
 * clés contiennent `:` : `//registry.npmjs.org/:_authToken=…`).
 * ponytail: pas de tableaux multi-lignes ni de tables inline, un vrai parseur TOML si besoin.
 */
function parseIni(text: string | undefined, eqOnly = false): Map<string, string> {
  const out = new Map<string, string>();
  let section = '';
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sec = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (sec) {
      section = sec[1].trim();
      continue;
    }
    const kv = (eqOnly ? /^([^=\s][^=]*?)\s*=\s*(.*)$/ : /^([^=:\s][^=:]*?)\s*[=:]\s*(.*)$/).exec(line);
    if (kv) out.set(section ? `${section}.${kv[1].trim()}` : kv[1].trim(), kv[2].trim().replace(/^(["'])(.*)\1$/, '$2'));
  }
  return out;
}

// ───────────────────────────── variables d'environnement ─────────────────────────────

interface EnvEntry {
  value: string;
  line: number;
}

function parseEnv(text: string | undefined, includeCommented = false): Map<string, EnvEntry> {
  const out = new Map<string, EnvEntry>();
  (text ?? '').split('\n').forEach((raw, i) => {
    const re = includeCommented ? /^\s*#?\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=(.*)$/ : /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=(.*)$/;
    const m = re.exec(raw);
    if (m && !out.has(m[1])) out.set(m[1], { value: m[2].trim(), line: i + 1 });
  });
  return out;
}

const ENV_REFS: RegExp[] = [
  /\bprocess\.env\.([A-Za-z_]\w*)/g,
  /\bprocess\.env\[\s*['"`]([A-Za-z_]\w*)['"`]\s*\]/g,
  /\bimport\.meta\.env\.([A-Za-z_]\w*)/g,
  /\bos\.environ\s*\[\s*['"]([A-Za-z_]\w*)['"]\s*\]/g,
  /\bos\.environ\.get\s*\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bos\.getenv\s*\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bos\.(?:Getenv|LookupEnv)\s*\(\s*"([A-Za-z_]\w*)"/g,
  /\bENV\s*\[\s*['"]([A-Za-z_]\w*)['"]\s*\]/g,
  /\bENV\.fetch\s*\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\bSystem\.getenv\s*\(\s*"([A-Za-z_]\w*)"/g,
  /\bDeno\.env\.get\s*\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /\benv::var\s*\(\s*"([A-Za-z_]\w*)"/g,
  /(?<![\w.])env\s*\(\s*['"]([A-Z][A-Z0-9_]*)['"]/g,
];

/** Variables fournies par l'environnement d'exécution : inutile de les documenter. */
const WELL_KNOWN_ENV = new Set(['NODE_ENV', 'CI', 'HOME', 'PATH', 'PWD', 'TZ', 'LANG', 'USER', 'SHELL', 'TMPDIR', 'TEMP', 'TMP', 'HOSTNAME', 'MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL', 'NEXT_RUNTIME', 'DEBUG']);
const WELL_KNOWN_PREFIX = /^(GITHUB_|RUNNER_|npm_|VERCEL_|NETLIFY|CF_PAGES|RAILWAY_|RENDER_|K_SERVICE|AWS_LAMBDA_|LAMBDA_|FUNCTIONS_)/;

export function envRefs(line: string): string[] {
  const names = new Set<string>();
  for (const re of ENV_REFS) for (const m of line.matchAll(re)) names.add(m[1]);
  return [...names].filter((n) => !WELL_KNOWN_ENV.has(n) && !WELL_KNOWN_PREFIX.test(n));
}

const mentions = (text: string | undefined, name: string) => !!text && new RegExp(`(^|[^\\w])${name}([^\\w]|$)`).test(text);

/** Première ligne (1-based) qui lit vraiment la variable dans l'environnement (process.env.X, os.getenv…), pas une simple homonyme. */
function envReadLine(text: string | undefined, name: string): number | undefined {
  if (!mentions(text, name)) return undefined;
  const i = text!.split('\n').findIndex((l) => l.includes(name) && envRefs(l).includes(name));
  return i >= 0 ? i + 1 : undefined;
}

// ───────────────────────────── Dockerfile ─────────────────────────────

interface DockerInfo {
  from: string[];
  stages: (string | undefined)[];
  expose: string[];
  user?: string;
  env: Map<string, string>;
  args: string[];
  cmd?: string;
  entrypoint?: string;
  healthcheck?: string;
}

function execForm(args: string): string {
  if (args.startsWith('[')) {
    try {
      const list = JSON.parse(args);
      if (Array.isArray(list)) return list.join(' ');
    } catch {
      /* forme shell */
    }
  }
  return args;
}

/** ponytail: on ne suit que la dernière étape (USER, CMD, EXPOSE… sont réinitialisés à chaque FROM), sans résoudre l'héritage `FROM builder`. */
export function parseDockerfile(text: string | undefined): DockerInfo | undefined {
  if (text === undefined) return undefined;
  const info: DockerInfo = { from: [], stages: [], expose: [], env: new Map(), args: [] };
  const logical: string[] = [];
  let buf = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('#') || (!line && !buf)) continue;
    if (line.endsWith('\\')) {
      buf += `${line.slice(0, -1).trim()} `;
      continue;
    }
    logical.push(buf + line);
    buf = '';
  }
  if (buf) logical.push(buf);

  for (const l of logical) {
    const m = /^(\w+)\s+(.*)$/.exec(l);
    if (!m) continue;
    const args = m[2].trim();
    switch (m[1].toUpperCase()) {
      case 'FROM': {
        const parts = args.split(/\s+/).filter((p) => !p.startsWith('--'));
        info.from.push(parts[0]);
        info.stages.push(/^as$/i.test(parts[1] ?? '') ? parts[2] : undefined);
        info.expose = [];
        info.user = info.cmd = info.entrypoint = info.healthcheck = undefined;
        break;
      }
      case 'EXPOSE':
        info.expose.push(...args.split(/\s+/).filter(Boolean));
        break;
      case 'USER':
        info.user = args;
        break;
      case 'ENV':
        if (/^[A-Za-z_][\w.-]*=/.test(args)) {
          for (const kv of args.matchAll(/([A-Za-z_][\w.-]*)=("(?:\\.|[^"])*"|'[^']*'|\S*)/g)) info.env.set(kv[1], kv[2]);
        } else {
          const [k, ...rest] = args.split(/\s+/);
          info.env.set(k, rest.join(' '));
        }
        break;
      case 'ARG':
        info.args.push(args.split('=')[0].trim());
        break;
      case 'CMD':
        info.cmd = execForm(args);
        break;
      case 'ENTRYPOINT':
        info.entrypoint = execForm(args);
        break;
      case 'HEALTHCHECK':
        info.healthcheck = args;
        break;
    }
  }
  return info;
}

/** `node:18-alpine` → { name: node, major: 18 }. */
function imageVersion(image: string): { name: string; major?: number } {
  const ref = image.split('@')[0];
  const colon = ref.lastIndexOf(':');
  const hasTag = colon > ref.lastIndexOf('/');
  const name = hasTag ? ref.slice(0, colon) : ref;
  const major = hasTag ? /^v?(\d+)/.exec(ref.slice(colon + 1))?.[1] : undefined;
  return { name, major: major === undefined ? undefined : Number(major) };
}

function dockerFacts(file: string, beforeText: string | undefined, afterText: string | undefined, findings: Finding[]): string[] {
  const b = parseDockerfile(beforeText);
  const a = parseDockerfile(afterText);
  if (!a) return [];
  const facts: (string | undefined)[] = [];
  const bf = b?.from ?? [];
  if (!b || bf.length === a.from.length) {
    a.from.forEach((img, i) => {
      const label = a.from.length > 1 ? tr(`Image (étape ${a.stages[i] ?? i + 1})`, `Image (stage ${a.stages[i] ?? i + 1})`) : tr('Image de base', 'Base image');
      facts.push(change(label, bf[i], img));
      if (!bf[i] || bf[i] === img) return;
      const before = imageVersion(bf[i]);
      const after = imageVersion(img);
      if (before.name === after.name && before.major !== undefined && after.major !== undefined && before.major !== after.major) {
        findings.push(
          finding('infra', 'info', `base-image-major:${file}:${i}`, tr(`Version majeure de l'image de base : ${after.name} ${before.major} → ${after.major}`, `Base image major version: ${after.name} ${before.major} → ${after.major}`), {
            detail: tr(
              `${bf[i]} → ${img} : vérifier la compatibilité du runtime (modules natifs, API retirées) et aligner la version utilisée en CI.`,
              `${bf[i]} → ${img}: check runtime compatibility (native modules, removed APIs) and align the version used in CI.`,
            ),
            file,
            line: lineOf(afterText, new RegExp(`^\\s*FROM\\s+(--\\S+\\s+)*${img.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')),
          }),
        );
      }
    });
  } else {
    const d = setDiff(bf, a.from);
    facts.push(...d.added.map((x) => tr(`Image ajoutée : ${x}`, `Image added: ${x}`)), ...d.removed.map((x) => tr(`Image retirée : ${x}`, `Image removed: ${x}`)));
  }
  const ports = setDiff(b?.expose ?? [], a.expose);
  facts.push(...ports.added.map((p) => tr(`Port exposé ajouté : ${p}`, `Exposed port added: ${p}`)), ...ports.removed.map((p) => tr(`Port exposé retiré : ${p}`, `Exposed port removed: ${p}`)));
  if (a.user !== b?.user) {
    facts.push(a.user && !b?.user ? tr(`Utilisateur d'exécution défini : ${a.user}`, `Runtime user set: ${a.user}`) : change(tr("Utilisateur d'exécution", 'Runtime user'), b?.user, a.user ?? tr('root (par défaut)', 'root (default)')));
  }
  const env = setDiff(b?.env.keys() ?? [], a.env.keys());
  facts.push(...env.added.map((k) => tr(`ENV ajoutée : ${k}`, `ENV added: ${k}`)), ...env.removed.map((k) => tr(`ENV retirée : ${k}`, `ENV removed: ${k}`)));
  for (const [k, v] of a.env) if (b?.env.has(k) && b.env.get(k) !== v) facts.push(tr(`ENV modifiée : ${k}`, `ENV changed: ${k}`));
  const args = setDiff(b?.args ?? [], a.args);
  facts.push(...args.added.map((k) => tr(`ARG ajouté : ${k}`, `ARG added: ${k}`)), ...args.removed.map((k) => tr(`ARG retiré : ${k}`, `ARG removed: ${k}`)));
  facts.push(change(tr('Commande de démarrage (CMD)', 'Start command (CMD)'), b?.cmd, a.cmd), change(tr("Point d'entrée (ENTRYPOINT)", 'Entry point (ENTRYPOINT)'), b?.entrypoint, a.entrypoint));
  if (a.healthcheck !== b?.healthcheck) {
    facts.push(!a.healthcheck ? tr('HEALTHCHECK retiré', 'HEALTHCHECK removed') : !b?.healthcheck ? tr(`HEALTHCHECK ajouté : ${short(a.healthcheck)}`, `HEALTHCHECK added: ${short(a.healthcheck)}`) : change('HEALTHCHECK', b.healthcheck, a.healthcheck));
  }
  return facts.filter((x): x is string => !!x);
}

// ───────────────────────────── docker compose ─────────────────────────────

function composeFacts(before: unknown, after: unknown): string[] {
  const services = (doc: unknown) => obj(obj(doc).services);
  const bs = services(before);
  const as = services(after);
  const image = (s: Obj) => s.image ?? (s.build ? `build ${typeof s.build === 'string' ? s.build : (s.build.context ?? '.')}` : undefined);
  const ports = (s: Obj) => arr(s.ports).map((p) => (p && typeof p === 'object' ? `${p.published ?? ''}:${p.target ?? ''}` : String(p)));
  const volumes = (s: Obj) => arr(s.volumes).map((v) => (v && typeof v === 'object' ? `${v.source ?? ''}:${v.target ?? ''}` : String(v)));
  const envKeys = (s: Obj) => (Array.isArray(s.environment) ? s.environment.map((e: unknown) => String(e).split('=')[0]) : Object.keys(obj(s.environment)));
  const facts: (string | undefined)[] = [];
  for (const name of [...new Set([...Object.keys(as), ...Object.keys(bs)])]) {
    const b = obj(bs[name]);
    const a = obj(as[name]);
    if (!(name in bs)) {
      facts.push(`${tr('Service ajouté :', 'Service added:')} ${name}${image(a) ? ` (${short(image(a))})` : ''}`);
      continue;
    }
    if (!(name in as)) {
      facts.push(`${tr('Service retiré :', 'Service removed:')} ${name}`);
      continue;
    }
    facts.push(change(`Image (${name})`, image(b), image(a)));
    const p = setDiff(ports(b), ports(a));
    facts.push(...p.added.map((x) => tr(`Port ajouté (${name}) : ${x}`, `Port added (${name}): ${x}`)), ...p.removed.map((x) => tr(`Port retiré (${name}) : ${x}`, `Port removed (${name}): ${x}`)));
    const v = setDiff(volumes(b), volumes(a));
    facts.push(...v.added.map((x) => tr(`Volume ajouté (${name}) : ${short(x)}`, `Volume added (${name}): ${short(x)}`)), ...v.removed.map((x) => tr(`Volume retiré (${name}) : ${short(x)}`, `Volume removed (${name}): ${short(x)}`)));
    const e = setDiff(envKeys(b), envKeys(a));
    facts.push(...e.added.map((x) => tr(`Variable ajoutée (${name}) : ${x}`, `Variable added (${name}): ${x}`)), ...e.removed.map((x) => tr(`Variable retirée (${name}) : ${x}`, `Variable removed (${name}): ${x}`)));
    facts.push(change(`${tr('Commande', 'Command')} (${name})`, b.command, a.command));
  }
  return facts.filter((x): x is string => !!x);
}

// ───────────────────────────── CI / CD ─────────────────────────────

const DEPLOY_STEP = /\b(deploy\w*|migrat\w*|release|publish|terraform\s+apply|kubectl\s+(apply|rollout|set\s+image)|helm\s+(upgrade|install)|flyctl|serverless\s+deploy|cdk\s+deploy|pulumi\s+up|docker\s+push)\b/i;

interface CiStep {
  job: string;
  label: string;
  text: string;
}

function stepLabel(s: unknown): string {
  if (typeof s === 'string') return s;
  const o = obj(s);
  if (o.name) return String(o.name);
  if (o.uses) return String(o.uses).split('@')[0];
  if (typeof o.run === 'string') return firstLine(o.run);
  if (o.run && typeof o.run === 'object') return String(o.run.name ?? firstLine(o.run.command));
  return Object.keys(o)[0] ?? '?';
}

function stepText(s: unknown): string {
  if (typeof s === 'string') return s;
  const o = obj(s);
  const run = typeof o.run === 'string' ? o.run : (obj(o.run).command ?? '');
  return [o.name, o.uses, run].filter(Boolean).join(' ');
}

function stepsDiff(job: string, before: unknown[], after: unknown[], facts: (string | undefined)[], newSteps: CiStep[]) {
  const d = bagDiff(before.map(stepLabel), after.map(stepLabel));
  facts.push(...d.added.map((l) => tr(`Étape ajoutée (${job}) : ${short(l)}`, `Step added (${job}): ${short(l)}`)), ...d.removed.map((l) => tr(`Étape retirée (${job}) : ${short(l)}`, `Step removed (${job}): ${short(l)}`)));
  const added = new Set(d.added);
  for (const s of after) if (added.has(stepLabel(s))) newSteps.push({ job, label: stepLabel(s), text: stepText(s) });
}

function ghaTriggers(doc: Obj): string {
  const on = doc.on; // YAML 1.2 (défaut de la lib `yaml`) : `on` reste une chaîne, pas un booléen.
  if (typeof on === 'string') return on;
  if (Array.isArray(on)) return on.map(String).join(', ');
  return Object.keys(obj(on)).join(', ');
}

function ghaPermissions(p: unknown): string | undefined {
  if (p === undefined || p === null) return undefined;
  if (typeof p !== 'object') return String(p);
  return Object.entries(p as Obj).map(([k, v]) => `${k}: ${v}`).join(', ') || '{}';
}

const runsOn = (job: Obj) => (job['runs-on'] === undefined ? undefined : arr(job['runs-on']).join(', '));

function ghaFacts(beforeText: string | undefined, afterText: string | undefined, before: Obj | undefined, after: Obj, newSteps: CiStep[]): string[] {
  const facts: (string | undefined)[] = [];
  const b = before ?? {};
  facts.push(change(tr('Déclencheurs', 'Triggers'), ghaTriggers(b), ghaTriggers(after)));
  facts.push(change('Permissions', ghaPermissions(b.permissions), ghaPermissions(after.permissions)));
  const bj = obj(b.jobs);
  const aj = obj(after.jobs);
  const actions = (jobs: Obj) => {
    const out = new Map<string, Set<string>>();
    for (const job of Object.values(jobs)) {
      for (const s of arr(obj(job).steps)) {
        const uses = obj(s).uses;
        if (typeof uses !== 'string' || !uses.includes('@')) continue;
        const [name, version] = uses.split('@');
        if (!out.has(name)) out.set(name, new Set());
        out.get(name)!.add(version);
      }
      const reusable = obj(job).uses;
      if (typeof reusable === 'string' && reusable.includes('@')) {
        const [name, version] = reusable.split('@');
        if (!out.has(name)) out.set(name, new Set());
        out.get(name)!.add(version);
      }
    }
    return out;
  };
  for (const name of [...new Set([...Object.keys(aj), ...Object.keys(bj)])]) {
    const a = obj(aj[name]);
    const o = obj(bj[name]);
    if (!(name in bj)) {
      facts.push(`${tr('Job ajouté :', 'Job added:')} ${name}${runsOn(a) ? ` (${runsOn(a)})` : ''}`);
      for (const s of arr(a.steps)) newSteps.push({ job: name, label: stepLabel(s), text: stepText(s) });
      continue;
    }
    if (!(name in aj)) {
      facts.push(`${tr('Job retiré :', 'Job removed:')} ${name}`);
      continue;
    }
    facts.push(change(`runs-on (${name})`, runsOn(o), runsOn(a)));
    facts.push(change(`Permissions (${name})`, ghaPermissions(o.permissions), ghaPermissions(a.permissions)));
    stepsDiff(name, arr(o.steps), arr(a.steps), facts, newSteps);
    // Paramètres `with:` des actions présentes des deux côtés (ex. node-version 18 → 22).
    const withOf = (steps: unknown[]) => {
      const out = new Map<string, Obj>();
      for (const s of steps) {
        const uses = obj(s).uses;
        if (typeof uses === 'string' && !out.has(uses.split('@')[0])) out.set(uses.split('@')[0], obj(obj(s).with));
      }
      return out;
    };
    const bw = withOf(arr(o.steps));
    for (const [action, params] of withOf(arr(a.steps))) {
      if (!bw.has(action)) continue;
      facts.push(...mapFacts(flatten(bw.get(action)), flatten(params), (k) => `${k} (${action})`));
    }
  }
  const ba = actions(bj);
  for (const [name, versions] of actions(aj)) {
    const old = ba.get(name);
    if (old && [...old].sort().join(', ') !== [...versions].sort().join(', ')) facts.push(`Action ${name}${tr(' : ', ': ')}${[...old].sort().join(', ')} → ${[...versions].sort().join(', ')}`);
  }
  const secrets = (t?: string) => [...(t ?? '').matchAll(/\bsecrets\.([A-Za-z_]\w*)/g)].map((m) => m[1]);
  facts.push(...setDiff(secrets(beforeText), secrets(afterText)).added.map((s) => tr(`Secret utilisé : ${s}`, `Secret used: ${s}`)));
  return facts.filter((x): x is string => !!x);
}

const GITLAB_RESERVED = new Set(['stages', 'variables', 'default', 'include', 'workflow', 'image', 'services', 'before_script', 'after_script', 'cache', 'types']);

function gitlabFacts(before: Obj | undefined, after: Obj, newSteps: CiStep[]): string[] {
  const facts: (string | undefined)[] = [];
  const b = before ?? {};
  const jobs = (doc: Obj) => Object.fromEntries(Object.entries(doc).filter(([k, v]) => !GITLAB_RESERVED.has(k) && v && typeof v === 'object' && !Array.isArray(v)));
  const script = (j: Obj) => [...arr(j.before_script), ...arr(j.script), ...arr(j.after_script)].map(String);
  facts.push(change('Stages', arr(b.stages).join(', '), arr(after.stages).join(', ')));
  facts.push(change(tr('Image par défaut', 'Default image'), obj(b.default).image ?? b.image, obj(after.default).image ?? after.image));
  const bj = jobs(b);
  const aj = jobs(after);
  for (const name of [...new Set([...Object.keys(aj), ...Object.keys(bj)])]) {
    const a = obj(aj[name]);
    const o = obj(bj[name]);
    if (!(name in bj)) {
      facts.push(`${tr('Job ajouté :', 'Job added:')} ${name}${a.stage ? ` (stage ${a.stage})` : ''}`);
      for (const s of script(a)) newSteps.push({ job: name, label: s, text: `${name} ${a.stage ?? ''} ${s}` });
      continue;
    }
    if (!(name in aj)) {
      facts.push(`${tr('Job retiré :', 'Job removed:')} ${name}`);
      continue;
    }
    facts.push(change(`Stage (${name})`, o.stage, a.stage), change(`Image (${name})`, o.image, a.image));
    stepsDiff(name, script(o), script(a), facts, newSteps);
  }
  return facts.filter((x): x is string => !!x);
}

function circleFacts(before: Obj | undefined, after: Obj, newSteps: CiStep[]): string[] {
  const facts: (string | undefined)[] = [];
  const b = before ?? {};
  const bj = obj(b.jobs);
  const aj = obj(after.jobs);
  for (const name of [...new Set([...Object.keys(aj), ...Object.keys(bj)])]) {
    const a = obj(aj[name]);
    const o = obj(bj[name]);
    if (!(name in bj)) {
      facts.push(`${tr('Job ajouté :', 'Job added:')} ${name}`);
      for (const s of arr(a.steps)) newSteps.push({ job: name, label: stepLabel(s), text: stepText(s) });
    } else if (!(name in aj)) facts.push(`${tr('Job retiré :', 'Job removed:')} ${name}`);
    else {
      facts.push(change(`Image (${name})`, obj(arr(o.docker)[0]).image, obj(arr(a.docker)[0]).image));
      stepsDiff(name, arr(o.steps), arr(a.steps), facts, newSteps);
    }
  }
  const workflows = (doc: Obj) => Object.keys(obj(doc.workflows)).filter((k) => k !== 'version');
  const w = setDiff(workflows(b), workflows(after));
  facts.push(...w.added.map((x) => tr(`Workflow ajouté : ${x}`, `Workflow added: ${x}`)), ...w.removed.map((x) => tr(`Workflow retiré : ${x}`, `Workflow removed: ${x}`)));
  facts.push(...mapFacts(flatten(obj(b.orbs)), flatten(obj(after.orbs)), (k) => `Orb ${k}`));
  return facts.filter((x): x is string => !!x);
}

function jenkinsFacts(before: string | undefined, after: string | undefined, newSteps: CiStep[]): string[] {
  const stages = (t?: string) => [...(t ?? '').matchAll(/\bstage\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const d = setDiff(stages(before), stages(after));
  for (const s of d.added) newSteps.push({ job: s, label: s, text: s });
  return [...d.added.map((s) => tr(`Stage ajouté : ${s}`, `Stage added: ${s}`)), ...d.removed.map((s) => tr(`Stage retiré : ${s}`, `Stage removed: ${s}`))];
}

// ───────────────────────────── Kubernetes ─────────────────────────────

function k8sResources(text: string | undefined): Map<string, Obj> {
  const out = new Map<string, Obj>();
  for (const doc of parseYamlAll(text)) {
    const d = obj(doc);
    const list = d.kind === 'List' ? arr(d.items).map(obj) : [d];
    for (const r of list) {
      if (typeof r.kind !== 'string' || !r.apiVersion) continue;
      const key = `${r.kind}/${obj(r.metadata).name ?? '?'}`;
      if (!out.has(key)) out.set(key, r);
    }
  }
  return out;
}

const podSpec = (r: Obj): Obj | undefined => {
  const spec = obj(r.spec);
  if (spec.template) return obj(obj(spec.template).spec);
  if (spec.jobTemplate) return obj(obj(obj(obj(spec.jobTemplate).spec).template).spec);
  return r.kind === 'Pod' ? spec : undefined;
};

const containersOf = (r: Obj): Map<string, Obj> => {
  const ps = podSpec(r);
  const out = new Map<string, Obj>();
  for (const c of [...arr(ps?.initContainers), ...arr(ps?.containers)]) if (obj(c).name) out.set(String(c.name), obj(c));
  return out;
};

function k8sFacts(file: string, beforeText: string | undefined, afterText: string | undefined, findings: Finding[]): string[] {
  const b = k8sResources(beforeText);
  const a = k8sResources(afterText);
  const facts: (string | undefined)[] = [];
  const replicasZero = (key: string, before: unknown, after: unknown) => {
    if (after !== 0 || before === 0) return;
    findings.push(
      finding('infra', 'warning', `replicas-zero:${file}:${key}`, tr(`Replicas à 0 : ${key} ne sera plus servi`, `Replicas at 0: ${key} will no longer be served`), {
        detail: tr('Aucun pod ne tournera après le déploiement. Vérifier que la mise à l’arrêt est voulue (et pas un réglage de test).', 'No pod will run after the deployment. Check that the shutdown is intended (and not a test setting).'),
        file,
        line: lineOf(afterText, /^\s*replicas\s*:\s*0\b/),
      }),
    );
  };
  for (const key of [...new Set([...a.keys(), ...b.keys()])]) {
    const after = a.get(key);
    const before = b.get(key);
    if (!before) {
      facts.push(tr(`Ressource ajoutée : ${key}`, `Resource added: ${key}`));
      replicasZero(key, undefined, obj(after!.spec).replicas);
      continue;
    }
    if (!after) {
      facts.push(tr(`Ressource retirée : ${key}`, `Resource removed: ${key}`));
      continue;
    }
    if (podSpec(after) || podSpec(before)) {
      facts.push(change(`${key} — replicas`, obj(before.spec).replicas, obj(after.spec).replicas));
      replicasZero(key, obj(before.spec).replicas, obj(after.spec).replicas);
      const bc = containersOf(before);
      for (const [name, c] of containersOf(after)) {
        const o = bc.get(name);
        if (!o) {
          facts.push(`${key} — ${tr('conteneur ajouté :', 'container added:')} ${name}${c.image ? ` (${short(c.image)})` : ''}`);
          continue;
        }
        facts.push(change(`${key} — image (${name})`, o.image, c.image));
        facts.push(...mapFacts(flatten(obj(o.resources)), flatten(obj(c.resources)), (k) => `${key} — ${k} (${name})`));
        const hadResources = Object.keys(obj(obj(o.resources).limits)).length + Object.keys(obj(obj(o.resources).requests)).length > 0;
        const hasLimits = Object.keys(obj(obj(c.resources).limits)).length > 0;
        if (hadResources && Object.keys(obj(obj(o.resources).limits)).length > 0 && !hasLimits) {
          findings.push(
            finding('infra', 'warning', `resources-removed:${file}:${key}:${name}`, tr(`Limites de ressources retirées : ${key} (${name})`, `Resource limits removed: ${key} (${name})`), {
              detail: tr('Sans limites CPU/mémoire, le conteneur peut saturer le nœud et perturber les autres pods.', 'Without CPU/memory limits, the container can saturate the node and disrupt other pods.'),
              file,
            }),
          );
        }
        const env = setDiff(arr(o.env).map((e) => String(obj(e).name)), arr(c.env).map((e) => String(obj(e).name)));
        facts.push(...env.added.map((x) => tr(`${key} — variable ajoutée (${name}) : ${x}`, `${key} — variable added (${name}): ${x}`)), ...env.removed.map((x) => tr(`${key} — variable retirée (${name}) : ${x}`, `${key} — variable removed (${name}): ${x}`)));
        const port = (p: unknown) => String(obj(p).containerPort ?? p);
        const ports = setDiff(arr(o.ports).map(port), arr(c.ports).map(port));
        facts.push(...ports.added.map((x) => tr(`${key} — port ajouté (${name}) : ${x}`, `${key} — port added (${name}): ${x}`)), ...ports.removed.map((x) => tr(`${key} — port retiré (${name}) : ${x}`, `${key} — port removed (${name}): ${x}`)));
      }
      for (const name of bc.keys()) if (!containersOf(after).has(name)) facts.push(`${key} — ${tr('conteneur retiré :', 'container removed:')} ${name}`);
    } else {
      // Service, Ingress, ConfigMap… : chemins modifiés hors métadonnées volatiles.
      const strip = (r: Obj) => ({ ...r, metadata: { ...obj(r.metadata), annotations: undefined, labels: obj(r.metadata).labels } });
      // Secret : toutes les valeurs de data / stringData sont sensibles, quel que soit le nom de la clé.
      const secret = key.startsWith('Secret/') ? (k: string) => /^(data|stringData)\./.test(k) || SECRET_KEY.test(k) : undefined;
      facts.push(...mapFacts(flatten(strip(before)), flatten(strip(after)), (k) => `${key} — ${k}`, secret));
    }
  }
  return facts.filter((x): x is string => !!x);
}

// ───────────────────────────── Terraform ─────────────────────────────

interface TfBlock {
  key: string;
  type: string;
  label: string;
  body: string;
}

/** Nom français, accord féminin (« e »), nom anglais. */
const TF_LABEL: Record<string, [string, string, string]> = {
  resource: ['Ressource', 'e', 'Resource'],
  data: ['Source de données', 'e', 'Data source'],
  module: ['Module', '', 'Module'],
  variable: ['Variable', 'e', 'Variable'],
  output: ['Sortie', 'e', 'Output'],
  provider: ['Provider', '', 'Provider'],
};

/** ponytail: blocs de premier niveau repérés par regex + comptage d'accolades (pas de parseur HCL). */
export function parseTerraform(text: string | undefined): { blocks: TfBlock[]; moved: Set<string> } {
  const blocks: TfBlock[] = [];
  const moved = new Set<string>();
  const src = text ?? '';
  const re = /^(resource|data|module|variable|output|provider|moved)\s*(?:"([^"]+)"\s*)?(?:"([^"]+)"\s*)?\{/gm;
  for (const m of src.matchAll(re)) {
    let depth = 0;
    let end = m.index! + m[0].length - 1;
    for (; end < src.length; end++) {
      if (src[end] === '{') depth++;
      else if (src[end] === '}' && --depth === 0) break;
    }
    const body = src.slice(m.index! + m[0].length, end).replace(/\s+/g, ' ').trim();
    if (m[1] === 'moved') {
      // moved { from = aws_instance.old  to = aws_instance.new } : l'ancienne adresse n'est pas détruite.
      const from = /from\s*=\s*([\w.[\]"-]+)/.exec(body)?.[1];
      if (from) moved.add(from);
      continue;
    }
    const label = m[3] ? `${m[2]}.${m[3]}` : (m[2] ?? '?');
    blocks.push({ key: `${m[1]}:${label}`, type: m[1], label, body });
  }
  return { blocks, moved };
}

function terraformFacts(ctx: AnalysisContext, f: FileChange, before: string | undefined, after: string | undefined, findings: Finding[]): string[] {
  if (basename(f.path) === '.terraform.lock.hcl') {
    const versions = (t?: string) => {
      const out = new Map<string, string>();
      for (const m of (t ?? '').matchAll(/provider\s+"([^"]+)"\s*\{[^}]*?version\s*=\s*"([^"]+)"/g)) out.set(m[1].replace(/^registry\.terraform\.io\//, ''), m[2]);
      return out;
    };
    return mapFacts(versions(before), versions(after), (k) => `Provider ${k}`);
  }
  if (f.path.endsWith('.tfvars')) return mapFacts(parseIni(before), parseIni(after), (k) => `Variable ${k}`);
  const b = parseTerraform(before);
  const a = parseTerraform(after);
  const bMap = new Map(b.blocks.map((x) => [x.key, x]));
  const aMap = new Map(a.blocks.map((x) => [x.key, x]));
  // Un bloc retiré ici mais présent dans un autre fichier modifié du même dossier a été déplacé.
  const dir = dirname(f.path);
  const elsewhere = new Map<string, string>();
  const allMoved = new Set(a.moved);
  for (const other of ctx.files) {
    if (other.path === f.path || other.status === 'deleted' || !other.path.endsWith('.tf') || dirname(other.path) !== dir) continue;
    const parsed = parseTerraform(ctx.readHead(other.path));
    for (const blk of parsed.blocks) elsewhere.set(blk.key, other.path);
    for (const mv of parsed.moved) allMoved.add(mv);
  }
  const facts: string[] = [];
  for (const blk of a.blocks) {
    const [noun, e, nounEn] = TF_LABEL[blk.type];
    const old = bMap.get(blk.key);
    if (!old) facts.push(tr(`${noun} ajouté${e} : ${blk.label}`, `${nounEn} added: ${blk.label}`));
    else if (old.body !== blk.body) {
      const ver = (s: string) => /\bversion\s*=\s*"([^"]+)"/.exec(s)?.[1];
      const source = (s: string) => /\bsource\s*=\s*"([^"]+)"/.exec(s)?.[1];
      const detail = blk.type === 'module' ? change(`Module ${blk.label} — version`, ver(old.body), ver(blk.body)) ?? change(`Module ${blk.label} — source`, source(old.body), source(blk.body)) : undefined;
      facts.push(detail ?? tr(`${noun} modifié${e} : ${blk.label}`, `${nounEn} changed: ${blk.label}`));
    }
  }
  for (const blk of b.blocks) {
    if (aMap.has(blk.key)) continue;
    const [noun, e, nounEn] = TF_LABEL[blk.type];
    const target = elsewhere.get(blk.key);
    if (target) {
      facts.push(tr(`${noun} déplacé${e} vers ${target} : ${blk.label}`, `${nounEn} moved to ${target}: ${blk.label}`));
      continue;
    }
    if (allMoved.has(blk.label) || allMoved.has(`module.${blk.label}`)) {
      facts.push(tr(`${noun} renommé${e} (bloc moved) : ${blk.label}`, `${nounEn} renamed (moved block): ${blk.label}`));
      continue;
    }
    facts.push(tr(`${noun} retiré${e} : ${blk.label}`, `${nounEn} removed: ${blk.label}`));
    if (blk.type === 'resource' || blk.type === 'module') {
      findings.push(
        finding('infra', 'warning', `tf-destroy:${f.path}:${blk.key}`, tr(`${blk.type === 'module' ? 'Module' : 'Ressource'} Terraform supprimé${e} : ${blk.label}`, `Terraform ${blk.type === 'module' ? 'module' : 'resource'} deleted: ${blk.label}`), {
          detail:
            blk.type === 'module'
              ? tr('Toutes les ressources du module seront détruites au prochain terraform apply. Si c’est un renommage, ajouter un bloc moved.', 'All the module’s resources will be destroyed on the next terraform apply. If it is a rename, add a moved block.')
              : tr('Elle sera détruite au prochain terraform apply, avec ses données éventuelles. Si c’est un renommage, ajouter un bloc moved.', 'It will be destroyed on the next terraform apply, along with any data. If it is a rename, add a moved block.'),
          file: f.path,
        }),
      );
    }
  }
  return facts;
}

// ───────────────────────────── build & configuration ─────────────────────────────

const DEP_FIELDS = new Set(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies', 'bundleDependencies', 'peerDependenciesMeta', 'overrides', 'resolutions', 'pnpm']);

function packageJsonFacts(before: string | undefined, after: string | undefined): string[] {
  const b = obj(parseJsonc(before));
  const a = obj(parseJsonc(after));
  const facts: string[] = [];
  const bs = obj(b.scripts);
  const as = obj(a.scripts);
  for (const k of Object.keys(as)) {
    if (!(k in bs)) facts.push(tr(`Script ajouté : ${k} (${short(as[k])})`, `Script added: ${k} (${short(as[k])})`));
    else if (bs[k] !== as[k]) facts.push(tr(`Script modifié : ${k} (${short(bs[k])} → ${short(as[k])})`, `Script changed: ${k} (${short(bs[k])} → ${short(as[k])})`));
  }
  for (const k of Object.keys(bs)) if (!(k in as)) facts.push(tr(`Script retiré : ${k}`, `Script removed: ${k}`));
  facts.push(...mapFacts(flatten(obj(b.engines)), flatten(obj(a.engines)), (k) => `engines.${k}`));
  const rest = (o: Obj) => Object.fromEntries(Object.entries(o).filter(([k]) => !DEP_FIELDS.has(k) && k !== 'scripts' && k !== 'engines'));
  facts.push(...mapFacts(flatten(rest(b)), flatten(rest(a))));
  return facts;
}

function structuredFacts(p: string, before: string | undefined, after: string | undefined): string[] | undefined {
  if (/\.jsonc?$/i.test(p) || /(^|\/)\.(babelrc|eslintrc|prettierrc|swcrc)$/.test(p)) {
    const b = parseJsonc(before);
    const a = parseJsonc(after);
    if ((before !== undefined && b === undefined) || (after !== undefined && a === undefined)) return undefined;
    return mapFacts(flatten(b), flatten(a));
  }
  if (/\.ya?ml$/i.test(p)) {
    const b = parseYaml(before);
    const a = parseYaml(after);
    if ((before !== undefined && b === undefined && before.trim()) || (after !== undefined && a === undefined && after.trim())) return undefined;
    return mapFacts(flatten(b), flatten(a));
  }
  if (/\.(toml|ini|cfg|conf|properties)$|(^|\/)\.(editorconfig|npmrc|yarnrc|pypirc)$/i.test(p)) {
    // pyproject.toml : les dépendances sont détaillées dans l'onglet Dépendances, pas de doublon ici.
    const keep = (m: Map<string, string>) =>
      basename(p) === 'pyproject.toml' ? new Map([...m].filter(([k]) => !/(^|[.-])(dependencies|requires)(\.|$)/i.test(k))) : m;
    const npmrc = /(^|\/)\.npmrc$/.test(p);
    return mapFacts(keep(parseIni(before, npmrc)), keep(parseIni(after, npmrc)));
  }
  if (/(^|\/)Makefile$|\.mk$/.test(p)) {
    const targets = (t?: string) => [...(t ?? '').matchAll(/^([A-Za-z0-9_.\-/]+)\s*:(?!=)/gm)].map((m) => m[1]);
    const d = setDiff(targets(before), targets(after));
    return [...d.added.map((x) => tr(`Cible ajoutée : ${x}`, `Target added: ${x}`)), ...d.removed.map((x) => tr(`Cible retirée : ${x}`, `Target removed: ${x}`))];
  }
  if (/(^|\/)\.[\w-]*ignore$/.test(p)) return lineFacts(before, after, ['Règle', 'Rule']);
  if (/(^|\/)CODEOWNERS$/.test(p)) return lineFacts(before, after, ['Règle', 'Rule']);
  if (/(^|\/)\.(nvmrc|node-version|python-version|ruby-version|tool-versions)$/.test(p)) {
    const v = change('Version', before?.trim(), after?.trim());
    return v ? [v] : [];
  }
  return undefined;
}

// ───────────────────────────── catégorisation ─────────────────────────────

const DOCKERFILE = /(^|\/)(Dockerfile[^/]*|[^/]+\.dockerfile)$/i;
const COMPOSE = /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i;
const TERRAFORM = /\.(tf|tfvars|hcl)$/i;
const HELM = /(^|\/)(charts?|helm)\/|(^|\/)Chart\.ya?ml$/i;
const SERVERLESS = /(^|\/)(serverless\.ya?ml|vercel\.json|now\.json|netlify\.toml|fly\.toml|app\.ya?ml|Procfile|render\.ya?ml|railway\.json|wrangler\.toml|amplify\.ya?ml)$/i;
const IAC = /\.bicep$|(^|\/)Pulumi[^/]*\.ya?ml$|(^|\/)cdk\.json$|(^|\/)(ansible|pulumi|cdk)\//i;
const K8S_PATH = /(^|\/)(k8s|kubernetes|manifests|kustomize|overlays)\/|(^|\/)kustomization\.ya?ml$/i;
const BUILD = /(^|\/)(package\.json|[tj]sconfig[^/]*\.json|Makefile|CMakeLists\.txt|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|pom\.xml|\.nvmrc|\.node-version|\.python-version|\.tool-versions|\.babelrc(\.json)?|\.npmrc|\.yarnrc(\.yml)?|turbo\.json|nx\.json|lerna\.json|pnpm-workspace\.yaml|deno\.jsonc?|bunfig\.toml)$/;
/** Manifestes purement « dépendances » : couverts par le spectre Dépendances. */
const DEP_MANIFEST = /(^|\/)(requirements[^/]*\.txt|Gemfile|Pipfile|go\.mod|go\.work|Cargo\.toml|composer\.json)$/;

function isK8s(text: string | undefined): boolean {
  return !!text && /^\s*apiVersion\s*:/m.test(text) && /^\s*kind\s*:/m.test(text) && k8sResources(text).size > 0;
}

interface Described {
  category: InfraCategory;
  facts: string[];
  steps: CiStep[];
}

function describe(ctx: AnalysisContext, f: FileChange, findings: Finding[]): Described | undefined {
  const p = f.path;
  const before = f.status === 'added' ? undefined : ctx.readBase(f.oldPath ?? p);
  const after = f.status === 'deleted' ? undefined : ctx.readHead(p);
  const steps: CiStep[] = [];
  const done = (category: InfraCategory, facts: string[] | undefined): Described => ({ category, facts: facts ?? lineFacts(before, after), steps });

  if (f.kind === 'ci') {
    const name = basename(p);
    if (name === 'Jenkinsfile') return done('ci', jenkinsFacts(before, after, steps));
    const b = parseYaml(before);
    const a = parseYaml(after);
    if (!a || typeof a !== 'object') return done('ci', after === undefined ? [] : undefined);
    const bo = b && typeof b === 'object' ? obj(b) : undefined;
    if (/^\.github\/workflows\//.test(p)) return done('ci', ghaFacts(before, after, bo, obj(a), steps));
    if (/(^|\/)\.gitlab-ci\.ya?ml$|^\.gitlab\//.test(p)) return done('ci', gitlabFacts(bo, obj(a), steps));
    if (/^\.circleci\//.test(p)) return done('ci', circleFacts(bo, obj(a), steps));
    return done('ci', mapFacts(flatten(b), flatten(a)));
  }
  if (DOCKERFILE.test(p)) return done('docker', dockerFacts(p, before, after, findings));
  if (COMPOSE.test(p)) {
    const b = parseYaml(before);
    const a = parseYaml(after);
    return done('docker', a === undefined && after !== undefined ? undefined : composeFacts(b, a));
  }
  if (/(^|\/)\.dockerignore$/.test(p)) return done('docker', lineFacts(before, after, ['Règle', 'Rule']));
  if (TERRAFORM.test(p)) return done('terraform', terraformFacts(ctx, f, before, after, findings));
  if (!isCode(p) && (HELM.test(p) || K8S_PATH.test(p) || (/\.ya?ml$/i.test(p) && (isK8s(after) || isK8s(before))))) {
    const helm = HELM.test(p);
    if (isK8s(after) || isK8s(before)) return done(helm ? 'helm' : 'kubernetes', k8sFacts(p, before, after, findings));
    if (/\.ya?ml$/i.test(p)) {
      const b = parseYaml(before);
      const a = parseYaml(after);
      if (a !== undefined || after === undefined) {
        const fb = flatten(b);
        const fa = flatten(a);
        for (const [k, v] of fa) {
          if (/(^|\.)(replicaCount|replicas)$/.test(k) && v === '0' && fb.get(k) !== '0') {
            findings.push(
              finding('infra', 'warning', `replicas-zero:${p}:${k}`, `Replicas ${tr('à 0 :', 'at 0:')} ${k}`, {
                detail: tr('Aucun pod ne tournera après le déploiement. Vérifier que la mise à l’arrêt est voulue.', 'No pod will run after the deployment. Check that the shutdown is intended.'),
                file: p,
                line: lineOf(after, new RegExp(`^\\s*${k.split('.').pop()}\\s*:\\s*0\\b`)),
              }),
            );
          }
        }
        return done(helm ? 'helm' : 'kubernetes', mapFacts(fb, fa));
      }
    }
    return done(helm ? 'helm' : 'kubernetes', undefined);
  }
  if (SERVERLESS.test(p)) return done('serverless', structuredFacts(p, before, after));
  if (IAC.test(p)) return done('iac', isCode(p) ? [tr(`Script d'infrastructure : +${f.additions} −${f.deletions} lignes`, `Infrastructure script: +${f.additions} −${f.deletions} lines`)] : structuredFacts(p, before, after));
  if (/(^|\/)package\.json$/.test(p)) return done('build', packageJsonFacts(before, after));
  if (/(^|\/)[tj]sconfig[^/]*\.json$/.test(p)) return done('build', mapFacts(flatten(parseJsonc(before)), flatten(parseJsonc(after))));
  if (BUILD.test(p)) return done('build', structuredFacts(p, before, after));
  if (f.kind === 'infra') return done('iac', isCode(p) ? [tr(`Script d'infrastructure : +${f.additions} −${f.deletions} lignes`, `Infrastructure script: +${f.additions} −${f.deletions} lines`)] : structuredFacts(p, before, after));
  return done('config', structuredFacts(p, before, after));
}

function capFacts(facts: string[]): string[] {
  if (facts.length <= MAX_FACTS) return facts;
  return [...facts.slice(0, MAX_FACTS - 1), tr(`… et ${facts.length - MAX_FACTS + 1} autres changements`, `… and ${facts.length - MAX_FACTS + 1} more changes`)];
}

// ───────────────────────────── analyse ─────────────────────────────

export async function analyzeInfra(ctx: AnalysisContext): Promise<InfraResult> {
  const items: InfraItem[] = [];
  const envVars: EnvVarChange[] = [];
  const findings: Finding[] = [];
  const templates = ctx.headPaths.filter(isEnvTemplate);
  const documented = new Set<string>();
  for (const t of templates) for (const name of parseEnv(ctx.readHead(t), true).keys()) documented.add(name);

  const deploySteps: { file: string; step: CiStep; line?: number }[] = [];
  for (const f of ctx.files) {
    if (f.binary || (f.skippable && f.status !== 'deleted')) continue;
    try {
      if (isEnvFile(f.path)) {
        const template = isEnvTemplate(f.path);
        const before = parseEnv(f.status === 'added' ? undefined : ctx.readBase(f.oldPath ?? f.path));
        const after = parseEnv(f.status === 'deleted' ? undefined : ctx.readHead(f.path));
        const d = setDiff(before.keys(), after.keys());
        const changed = [...after.keys()].filter((k) => before.has(k) && before.get(k)!.value !== after.get(k)!.value);
        items.push({
          file: f.path,
          category: 'env',
          status: f.status,
          facts: capFacts([
            ...d.added.map((k) => tr(`Variable ajoutée : ${k}`, `Variable added: ${k}`)),
            ...d.removed.map((k) => tr(`Variable retirée : ${k}`, `Variable removed: ${k}`)),
            ...changed.map((k) => (template ? tr(`Valeur par défaut modifiée : ${k}`, `Default value changed: ${k}`) : tr(`Valeur modifiée : ${k}`, `Value changed: ${k}`))),
          ]),
        });
        for (const k of d.added) envVars.push({ name: k, status: 'added', file: f.path, source: 'env', line: after.get(k)!.line });
        for (const k of d.removed) envVars.push({ name: k, status: 'removed', file: f.path, source: 'env' });
        if (template && d.added.length) {
          findings.push(
            finding('infra', 'info', `env-new:${f.path}`, d.added.length > 1
                ? tr(`${d.added.length} nouvelles variables d'environnement à configurer`, `${d.added.length} new environment variables to configure`)
                : tr(`Nouvelle variable d'environnement à configurer : ${d.added[0]}`, `New environment variable to configure: ${d.added[0]}`), {
              detail: `${d.added.join(', ')} — ${tr('à définir dans chaque environnement (CI, staging, production) avant le déploiement.', 'to define in every environment (CI, staging, production) before deploying.')}`,
              file: f.path,
              line: after.get(d.added[0])!.line,
            }),
          );
        }
        if (template) {
          for (const k of d.removed) {
            let user: string | undefined;
            let line: number | undefined;
            for (const p of ctx.headPaths) {
              if (!isCode(p) || p.includes('node_modules/')) continue;
              line = envReadLine(ctx.readHead(p), k);
              if (line) {
                user = p;
                break;
              }
            }
            if (!user) continue;
            findings.push(
              finding('infra', 'warning', `env-removed-used:${k}`, tr(`Variable retirée de ${basename(f.path)} mais encore lue par le code : ${k}`, `Variable removed from ${basename(f.path)} but still read by the code: ${k}`), {
                detail: tr(`${user} la lit toujours : la documenter à nouveau ou retirer son usage.`, `${user} still reads it: document it again or remove its use.`),
                file: user,
                line,
              }),
            );
          }
        }
        continue;
      }
      if (f.kind !== 'ci' && f.kind !== 'infra' && f.kind !== 'config') continue;
      if (DEP_MANIFEST.test(f.path)) continue;
      const described = describe(ctx, f, findings);
      if (!described) continue;
      // package.json dont seules les dépendances changent : rien à dire ici (onglet Dépendances).
      if (described.category === 'build' && /(^|\/)package\.json$/.test(f.path) && !described.facts.length && f.status === 'modified') continue;
      items.push({ file: f.path, category: described.category, status: f.status, facts: capFacts(described.facts) });
      const headText = f.status === 'deleted' ? undefined : ctx.readHead(f.path);
      for (const step of described.steps) {
        if (DEPLOY_STEP.test(step.text)) deploySteps.push({ file: f.path, step, line: lineOf(headText, firstLine(step.label)) });
      }
    } catch {
      // Un format inattendu ne doit jamais faire échouer le rapport : on liste le fichier sans faits.
      items.push({ file: f.path, category: f.kind === 'ci' ? 'ci' : f.kind === 'infra' ? 'iac' : 'config', status: f.status, facts: [] });
    }
  }

  // Étapes de déploiement / migration ajoutées en CI : un constat par fichier.
  const byFile = new Map<string, typeof deploySteps>();
  for (const d of deploySteps) byFile.set(d.file, [...(byFile.get(d.file) ?? []), d]);
  for (const [file, list] of byFile) {
    const shown = list.slice(0, 3).map((d) => tr(`« ${short(d.step.label)} » (job ${d.step.job})`, `“${short(d.step.label)}” (job ${d.step.job})`));
    findings.push(
      finding('infra', 'info', `ci-deploy:${file}`, list.length > 1
          ? tr(`${list.length} étapes de déploiement ou de migration ajoutées en CI`, `${list.length} deployment or migration steps added in CI`)
          : tr('Étape de déploiement ou de migration ajoutée en CI', 'Deployment or migration step added in CI'), {
        detail: `${shown.join(', ')}${list.length > 3 ? '…' : ''} — ${tr("vérifier l'environnement ciblé, les secrets utilisés et les déclencheurs du workflow.", 'check the target environment, the secrets used and the workflow triggers.')}`,
        file,
        line: list[0].line,
      }),
    );
  }

  // Variables nouvellement lues par le code (lignes ajoutées uniquement).
  const seen = new Set<string>();
  for (const f of ctx.files) {
    if (f.status === 'deleted' || f.binary || f.skippable || !isCode(f.path) || !['source', 'config', 'infra'].includes(f.kind)) continue;
    const before = f.status === 'added' ? undefined : ctx.readBase(f.oldPath ?? f.path);
    for (const { line, text } of addedLines(f.hunks)) {
      for (const name of envRefs(text)) {
        if (seen.has(`${name}\0${f.path}`) || mentions(before, name)) continue;
        seen.add(`${name}\0${f.path}`);
        envVars.push({ name, status: 'added', file: f.path, source: 'code', line, documented: documented.has(name) });
      }
    }
  }
  if (templates.length) {
    const reported = new Set<string>();
    for (const v of [...envVars].sort((x, y) => cmp(x.file, y.file) || (x.line ?? 0) - (y.line ?? 0))) {
      if (v.source !== 'code' || v.documented || reported.has(v.name)) continue;
      reported.add(v.name);
      findings.push(
        finding('infra', 'warning', `env-undocumented:${v.name}`, tr(`Variable d'environnement non documentée : ${v.name}`, `Undocumented environment variable: ${v.name}`), {
          detail: tr(
            `Lue par le code mais absente de ${templates.join(', ')} : l'y ajouter pour que la CI et les environnements de déploiement la définissent.`,
            `Read by the code but missing from ${templates.join(', ')}: add it so that CI and deployment environments define it.`,
          ),
          file: v.file,
          line: v.line,
        }),
      );
    }
  }

  items.sort((a, b) => cmp(a.file, b.file));
  envVars.sort((a, b) => cmp(a.name, b.name) || cmp(a.source, b.source) || cmp(a.file, b.file));
  return { items, envVars, findings: uniqueFindings(findings) };
}
