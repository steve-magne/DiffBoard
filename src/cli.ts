#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import picomatch from 'picomatch';
import YAML from 'yaml';
import { defaultBase, git, repoRoot } from './git.js';
import { detectMap, detectStack, renderMapYaml } from './map/detect.js';
import { CONFIG_FILE, createModuleResolver, loadProject, MAP_FILE, parseConfig, UNMAPPED_PREFIX, validateMap } from './map/project.js';
import { renderHtml } from './render/html.js';
import { renderMarkdown } from './render/markdown.js';
import { buildReport, VERSION } from './report.js';
import { allFindings } from './summary.js';
import { SPECTRA, type PullRequestInfo, type Report, type RiskLevel } from './types/index.js';

const HELP = `DiffBoard ${VERSION} — comprendre l'impact d'une pull request en un coup d'œil.

Usage : diffboard <commande> [options]

Commandes
  init                 Détecte la cartographie du projet → .diffboard/map.yml + config.yml
      --force          Écrase les fichiers existants
      --github         Ajoute le workflow GitHub Actions (.github/workflows/diffboard.yml)
      --skill          Ajoute la skill d'agent pour enrichir la cartographie (.claude/skills/)

  report               Génère le rapport interactif d'une PR (HTML autonome)
      --base <ref>     Branche/commit de base (défaut : base de la PR, config, origin/HEAD)
      --head <ref>     Commit analysé (défaut : HEAD)
      --out <dir>      Dossier de sortie (défaut : diffboard-report) → index.html
      --json <file>    Écrit aussi le rapport brut en JSON
      --markdown <f>   Écrit la synthèse Markdown (commentaire de PR)
      --url <url>      URL publique du rapport (liens du commentaire)
      --pr <n>         Numéro de PR (auto sur GitHub Actions)
      --title <t>      Titre de la PR
      --shots-base <d> Captures de la base (diffboard capture)
      --shots-head <d> Captures du head
      --no-merge-base  Compare directement base et head (sans merge-base)
      --fail-on <lvl>  Code de sortie 2 si risque ≥ low|medium|high|critical
      --open           Ouvre le rapport dans le navigateur

  capture              Capture des pages d'une application démarrée (Playwright)
      --url <url>      URL de l'application (défaut : config ui.baseUrl)
      --out <dir>      Dossier des captures
      --routes <a,b>   Routes à capturer (défaut : config ui.routes)
      --from <json>    Rapport JSON : capture les routes impactées par la PR

  map                  Vérifie la cartographie (couverture, couches inconnues)
      --update         Ajoute les répertoires non couverts sans toucher aux modules existants

  comment              Publie/met à jour le commentaire DiffBoard d'une PR GitHub
      --body <file>    Fichier Markdown (sortie de report --markdown)
      --pr <n>         Numéro de PR (auto sur GitHub Actions)
      --repo <o/n>     Dépôt (défaut : $GITHUB_REPOSITORY)

  --version, --help
`;

const cwd = process.cwd();

function fail(message: string, code = 1): never {
  console.error(`✖ ${message}`);
  process.exit(code);
}

/** Contexte de PR fourni par GitHub Actions (événements pull_request*). */
function githubEvent(): { pr?: PullRequestInfo; base?: string; head?: string; baseRef?: string; headRef?: string } {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath || !existsSync(eventPath)) return {};
  try {
    const pr = JSON.parse(readFileSync(eventPath, 'utf8')).pull_request;
    if (!pr) return {};
    return {
      pr: { number: pr.number, title: pr.title, url: pr.html_url, author: pr.user?.login, body: pr.body ?? undefined },
      base: pr.base?.sha,
      head: pr.head?.sha,
      baseRef: pr.base?.ref,
      headRef: pr.head?.ref,
    };
  } catch {
    return {};
  }
}

/** Fichiers du répertoire de travail (suivis + non suivis non ignorés). */
function workingFiles(root: string): string[] {
  return git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean).sort();
}

const readWorking = (root: string) => (p: string) => {
  try {
    return readFileSync(path.join(root, p), 'utf8');
  } catch {
    return undefined;
  }
};

function openInBrowser(file: string) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', file] : [file];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
}

const RISK_ORDER: RiskLevel[] = ['low', 'medium', 'high', 'critical'];
const RISK_FR: Record<RiskLevel, string> = { low: 'faible', medium: 'modéré', high: 'élevé', critical: 'critique' };
const SPECTRUM_FR: Record<string, string> = {
  architecture: 'Architecture', ui: 'Interface', database: 'Base de données', api: 'API', dependencies: 'Dépendances',
  infra: 'Infra & config', security: 'Sécurité', tests: 'Tests',
};

function printSummary(report: Report, out: string) {
  const s = report.summary;
  const icon = { critical: '●', warning: '▲', info: '·', none: ' ' } as const;
  console.log(`\nDiffBoard · ${report.base.shortSha}…${report.head.shortSha} · ${s.files} fichiers (+${s.additions} −${s.deletions})`);
  console.log(`Risque ${RISK_FR[s.risk.level]} (${s.risk.score}/100) · ~${s.reviewMinutes} min de revue · ${s.skippableFiles} fichier(s) à survoler\n`);
  for (const sp of SPECTRA) {
    const st = s.spectra[sp];
    if (st.touched) console.log(`  ${icon[st.severity]} ${SPECTRUM_FR[sp].padEnd(16)} ${st.headline}`);
  }
  const top = allFindings(report).filter((f) => f.severity === 'critical').slice(0, 5);
  if (top.length) console.log(`\n  Critique :\n${top.map((f) => `   - ${f.title}${f.file ? ` (${f.file})` : ''}`).join('\n')}`);
  console.log(`\n→ ${out}\n`);
}

async function cmdReport(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string' }, head: { type: 'string' }, out: { type: 'string' }, json: { type: 'string' },
      markdown: { type: 'string' }, url: { type: 'string' }, pr: { type: 'string' }, title: { type: 'string' },
      'shots-base': { type: 'string' }, 'shots-head': { type: 'string' }, 'no-merge-base': { type: 'boolean' },
      'fail-on': { type: 'string' }, open: { type: 'boolean' }, quiet: { type: 'boolean' },
    },
  });
  const root = repoRoot(cwd);
  const gh = githubEvent();
  const config = parseConfig(readWorking(root)(CONFIG_FILE));
  const base = values.base ?? gh.base ?? config.base ?? defaultBase(root);
  const head = values.head ?? gh.head ?? 'HEAD';
  const outDir = path.resolve(cwd, values.out ?? 'diffboard-report');
  const pr: PullRequestInfo | undefined =
    gh.pr || values.pr || values.title ? { ...gh.pr, ...(values.pr ? { number: Number(values.pr) } : {}), ...(values.title ? { title: values.title } : {}) } : undefined;

  mkdirSync(outDir, { recursive: true });
  const { report } = await buildReport({
    root,
    base,
    head,
    mergeBase: !values['no-merge-base'],
    pr,
    baseRef: values.base ? undefined : gh.baseRef,
    headRef: values.head ? undefined : gh.headRef,
    shotsBase: values['shots-base'] && path.resolve(cwd, values['shots-base']),
    shotsHead: values['shots-head'] && path.resolve(cwd, values['shots-head']),
    outDir,
  });

  const htmlFile = path.join(outDir, 'index.html');
  writeFileSync(htmlFile, renderHtml(report));
  if (values.json) writeFileSync(path.resolve(cwd, values.json), JSON.stringify(report, null, 2));
  if (values.markdown) writeFileSync(path.resolve(cwd, values.markdown), renderMarkdown(report, values.url));
  if (!values.quiet) printSummary(report, path.relative(cwd, htmlFile) || htmlFile);
  if (values.open) openInBrowser(htmlFile);

  const failOn = values['fail-on'] as RiskLevel | undefined;
  if (failOn) {
    if (!RISK_ORDER.includes(failOn)) fail(`--fail-on : niveau inconnu « ${failOn} »`);
    if (RISK_ORDER.indexOf(report.summary.risk.level) >= RISK_ORDER.indexOf(failOn)) {
      console.error(`✖ Risque ${RISK_FR[report.summary.risk.level]} ≥ seuil ${RISK_FR[failOn]}`);
      process.exitCode = 2;
    }
  }
}

function copyTemplate(root: string, from: URL, to: string, force?: boolean) {
  const dest = path.join(root, to);
  if (existsSync(dest) && !force) return console.log(`  · ${to} existe déjà (--force pour écraser)`);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, readFileSync(from, 'utf8'));
  console.log(`  ✔ ${to}`);
}

function cmdInit(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { force: { type: 'boolean' }, github: { type: 'boolean' }, skill: { type: 'boolean' } } });
  const root = repoRoot(cwd);
  const files = workingFiles(root);
  const read = readWorking(root);
  const stack = detectStack(files, read);
  const map = detectMap(files, read);
  console.log(`\nDiffBoard · initialisation de la cartographie (${files.length} fichiers)\n`);
  console.log(`  Stack     : ${[...stack.frameworks, ...stack.databases, ...stack.apis].join(', ') || '—'}`);
  console.log(`  Langages  : ${stack.languages.map((l) => `${l.name} (${l.files})`).join(', ') || '—'}`);
  console.log(`  Modules   : ${map.modules.length} · couches : ${map.layers.map((l) => l.id).join(', ')}\n`);

  const mapFile = path.join(root, MAP_FILE);
  if (existsSync(mapFile) && !values.force) console.log(`  · ${MAP_FILE} existe déjà (--force pour écraser, ou « diffboard map --update »)`);
  else {
    mkdirSync(path.dirname(mapFile), { recursive: true });
    writeFileSync(mapFile, renderMapYaml(map, stack));
    console.log(`  ✔ ${MAP_FILE}`);
  }
  copyTemplate(root, new URL('../templates/config.yml', import.meta.url), CONFIG_FILE, values.force);
  if (values.github) copyTemplate(root, new URL('../templates/github-workflow.yml', import.meta.url), '.github/workflows/diffboard.yml', values.force);
  if (values.skill) copyTemplate(root, new URL('../skills/diffboard-map/SKILL.md', import.meta.url), '.claude/skills/diffboard-map/SKILL.md', values.force);
  console.log(`
Prochaines étapes
  1. Relisez ${MAP_FILE} : noms, descriptions, couches, zones critiques, règles.
     Astuce : demandez à votre agent « enrichis la cartographie DiffBoard » (skill diffboard-map).
  2. diffboard map            → vérifie la couverture
  3. diffboard report --open  → rapport de la branche courante
`);
}

function cmdMap(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { update: { type: 'boolean' } } });
  const root = repoRoot(cwd);
  // Les fichiers de DiffBoard lui-même ne font pas partie de la cartographie.
  const files = workingFiles(root).filter((f) => !f.startsWith('.diffboard/'));
  const read = readWorking(root);
  const mapFile = path.join(root, MAP_FILE);
  if (!existsSync(mapFile)) fail(`${MAP_FILE} introuvable : lancez « diffboard init ».`);
  const text = readFileSync(mapFile, 'utf8');
  const map = validateMap(YAML.parse(text));

  if (values.update) {
    const covered = (f: string) => map.modules.some((m) => picomatch(m.paths.flatMap((g) => (/[*?{[]/.test(g) ? [g] : [g, `${g}/**`])), { dot: true })(f));
    const uncovered = files.filter((f) => !covered(f));
    const detected = detectMap(uncovered, read).modules.filter((m) => !map.modules.some((x) => x.id === m.id));
    if (!detected.length) return console.log('✔ Cartographie à jour : tous les répertoires sont couverts.');
    const doc = YAML.parseDocument(text);
    for (const m of detected) (doc.get('modules') as YAML.YAMLSeq).add(doc.createNode({ ...m, description: '' }));
    writeFileSync(mapFile, doc.toString({ lineWidth: 120 }));
    console.log(`✔ ${detected.length} module(s) ajouté(s) : ${detected.map((m) => m.id).join(', ')}`);
    return;
  }

  const { map: loaded } = loadProject(files, read);
  const moduleOf = createModuleResolver(loaded);
  const counts = new Map<string, number>();
  let unmapped = 0;
  for (const f of files) {
    const id = moduleOf(f);
    if (id.startsWith(UNMAPPED_PREFIX)) unmapped++;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const layers = new Set(loaded.layers.map((l) => l.id));
  const ids = new Set(loaded.modules.map((m) => m.id));
  const errors: string[] = [];
  for (const m of loaded.modules) if (m.layer && !layers.has(m.layer)) errors.push(`module « ${m.id} » : couche inconnue « ${m.layer} »`);
  for (const r of loaded.rules) for (const end of [r.from, r.to]) if (!layers.has(end) && !ids.has(end)) errors.push(`règle ${r.from} → ${r.to} : « ${end} » n'est ni une couche ni un module`);

  console.log(`\nCartographie · ${loaded.modules.length} modules · ${files.length} fichiers\n`);
  for (const m of loaded.modules) {
    const n = counts.get(m.id) ?? 0;
    console.log(`  ${n ? ' ' : '!'} ${m.id.padEnd(28)} ${String(n).padStart(5)}  ${m.layer ?? '—'}${m.critical ? ' · critique' : ''}${m.description ? '' : ' · sans description'}`);
  }
  const pct = files.length ? Math.round(((files.length - unmapped) / files.length) * 100) : 100;
  console.log(`\n  Couverture : ${pct} % (${unmapped} fichier(s) hors cartographie)`);
  if (unmapped) console.log('  → « diffboard map --update » pour ajouter les répertoires manquants');
  if (errors.length) fail(`\n${errors.map((e) => `  ✖ ${e}`).join('\n')}`);
  console.log('');
}

async function cmdCapture(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { url: { type: 'string' }, out: { type: 'string' }, routes: { type: 'string' }, from: { type: 'string' } } });
  const root = repoRoot(cwd);
  const config = parseConfig(readWorking(root)(CONFIG_FILE));
  const baseUrl = values.url ?? config.ui.baseUrl;
  if (!baseUrl) fail('URL de l’application requise : --url ou ui.baseUrl dans .diffboard/config.yml');
  if (!values.out) fail('--out requis');
  const { capture } = await import('./capture.js');
  const { routesToCapture } = await import('./analyzers/ui.js');
  // Priorité : --routes, puis ui.routes, puis routes impactées (--from). ui.params et ui.maxRoutes s'appliquent dans tous les cas.
  const explicit = values.routes?.split(',').map((r) => r.trim()).filter(Boolean);
  const ui = values.from ? (JSON.parse(readFileSync(path.resolve(cwd, values.from), 'utf8')) as Report).ui : { routes: [] };
  let routes = routesToCapture(ui, { ...config.ui, routes: explicit?.length ? explicit : config.ui.routes });
  if (!routes.length) routes = ['/'];
  const manifest = await capture({ baseUrl, routes, outDir: path.resolve(cwd, values.out), config: config.ui });
  const errors = manifest.entries.filter((e) => e.error);
  console.log(`✔ ${manifest.entries.length - errors.length} capture(s) → ${values.out}`);
  for (const e of errors) console.warn(`  ⚠ ${e.route} @${e.viewport} : ${e.error}`);
}

async function cmdComment(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { body: { type: 'string' }, pr: { type: 'string' }, repo: { type: 'string' } } });
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (!token) fail('GITHUB_TOKEN (ou GH_TOKEN) requis');
  if (!values.body) fail('--body <fichier.md> requis');
  const pr = Number(values.pr ?? githubEvent().pr?.number);
  const repo = values.repo ?? process.env.GITHUB_REPOSITORY;
  if (!pr || !repo) fail('--pr et --repo requis hors GitHub Actions');
  const { upsertComment } = await import('./github.js');
  const url = await upsertComment({ token, repo, pr, body: readFileSync(path.resolve(cwd, values.body), 'utf8'), apiUrl: process.env.GITHUB_API_URL });
  console.log(`✔ Commentaire publié : ${url}`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
  } catch {
    fail('git est introuvable dans le PATH');
  }
  switch (command) {
    case 'init':
      return cmdInit(rest);
    case 'report':
      return cmdReport(rest);
    case 'capture':
      return cmdCapture(rest);
    case 'map':
      return cmdMap(rest);
    case 'comment':
      return cmdComment(rest);
    case '--version':
    case '-v':
      return console.log(VERSION);
    case undefined:
    case '--help':
    case '-h':
    case 'help':
      return console.log(HELP);
    default:
      fail(`Commande inconnue « ${command} ».\n\n${HELP}`);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
