#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import picomatch from 'picomatch';
import YAML from 'yaml';
import { defaultBase, git, repoRoot } from './git.js';
import { LANGS, setLang, tr, type Lang } from './i18n.js';
import { detectMap, detectStack, renderMapYaml } from './map/detect.js';
import {
  AGENTS_SKILLS_FILE, CLAUDE_SKILL_FILE, CONFIG_FILE, createModuleResolver, loadProject, MAP_FILE, mergeAgentsSkillsConfig, parseConfig, UNMAPPED_PREFIX, validateMap,
} from './map/project.js';
import { renderHtml } from './render/html.js';
import { renderMarkdown } from './render/markdown.js';
import { buildReport, VERSION } from './report.js';
import { allFindings } from './summary.js';
import { SPECTRA, type PullRequestInfo, type Report, type RiskLevel } from './types/index.js';

const HELP_FR = `DiffBoard ${VERSION} — comprendre l'impact d'une pull request en un coup d'œil.

Usage : diffboard <commande> [options]

Commandes
  init                 Détecte la cartographie du projet → .diffboard/map.yml + config.yml
      --force          Écrase les fichiers existants
      --github         Ajoute le workflow GitHub Actions (.github/workflows/diffboard.yml)
      --skill          Ajoute la skill d'agent pour enrichir la cartographie (.claude/skills/ + .agents/skills.json)
      --lang <fr|en>   Langue du rapport, écrite dans config.yml (défaut : langue du système)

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
      --lang <fr|en>   Langue du rapport (défaut : lang de config.yml, sinon fr)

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

const HELP_EN = `DiffBoard ${VERSION} — understand the impact of a pull request at a glance.

Usage: diffboard <command> [options]

Commands
  init                 Detects the project map → .diffboard/map.yml + config.yml
      --force          Overwrites existing files
      --github         Adds the GitHub Actions workflow (.github/workflows/diffboard.yml)
      --skill          Adds the agent skill to enrich the map (.claude/skills/ + .agents/skills.json)
      --lang <fr|en>   Report language, written to config.yml (default: system language)

  report               Generates the interactive report of a PR (standalone HTML)
      --base <ref>     Base branch/commit (default: PR base, config, origin/HEAD)
      --head <ref>     Analyzed commit (default: HEAD)
      --out <dir>      Output folder (default: diffboard-report) → index.html
      --json <file>    Also writes the raw report as JSON
      --markdown <f>   Writes the Markdown summary (PR comment)
      --url <url>      Public URL of the report (comment links)
      --pr <n>         PR number (automatic on GitHub Actions)
      --title <t>      PR title
      --shots-base <d> Base screenshots (diffboard capture)
      --shots-head <d> Head screenshots
      --no-merge-base  Compares base and head directly (no merge-base)
      --fail-on <lvl>  Exit code 2 if risk ≥ low|medium|high|critical
      --open           Opens the report in the browser
      --lang <fr|en>   Report language (default: lang from config.yml, else fr)

  capture              Screenshots pages of a running application (Playwright)
      --url <url>      Application URL (default: config ui.baseUrl)
      --out <dir>      Screenshots folder
      --routes <a,b>   Routes to capture (default: config ui.routes)
      --from <json>    JSON report: captures the routes impacted by the PR

  map                  Checks the map (coverage, unknown layers)
      --update         Adds uncovered directories without touching existing modules

  comment              Posts/updates the DiffBoard comment of a GitHub PR
      --body <file>    Markdown file (output of report --markdown)
      --pr <n>         PR number (automatic on GitHub Actions)
      --repo <o/n>     Repository (default: $GITHUB_REPOSITORY)

  --version, --help
`;

/** Langue du système (LANG, LC_ALL…) : fr si elle commence par « fr », en sinon. */
const systemLang = (): Lang => (/^fr/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '') ? 'fr' : 'en');

/** Langue demandée (`--lang`, puis config), validée et appliquée aux messages et au rapport. */
function useLang(requested: string | undefined, fallback: Lang): Lang {
  const lang = (requested ?? fallback) as Lang;
  if (!LANGS.includes(lang)) fail(`--lang: « ${requested} » ? (${LANGS.join(', ')})`);
  setLang(lang);
  return lang;
}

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
const riskLabel = (l: RiskLevel) => ({ low: tr('faible', 'low'), medium: tr('modéré', 'medium'), high: tr('élevé', 'high'), critical: tr('critique', 'critical') })[l];
const spectrumLabel = (s: string) =>
  ({
    architecture: 'Architecture', ui: tr('Interface', 'UI'), database: tr('Base de données', 'Database'), api: 'API', dependencies: tr('Dépendances', 'Dependencies'),
    infra: 'Infra & config', security: tr('Sécurité', 'Security'), tests: 'Tests',
  })[s] ?? s;

function printSummary(report: Report, out: string) {
  const s = report.summary;
  const icon = { critical: '●', warning: '▲', info: '·', none: ' ' } as const;
  console.log(`\nDiffBoard · ${report.base.shortSha}…${report.head.shortSha} · ${s.files} ${tr('fichiers', 'files')} (+${s.additions} −${s.deletions})`);
  console.log(tr(`Risque ${riskLabel(s.risk.level)} (${s.risk.score}/100) · ~${s.reviewMinutes} min de revue · ${s.skippableFiles} fichier(s) à survoler\n`, `Risk ${riskLabel(s.risk.level)} (${s.risk.score}/100) · ~${s.reviewMinutes} min review · ${s.skippableFiles} file(s) to skim\n`));
  for (const sp of SPECTRA) {
    const st = s.spectra[sp];
    if (st.touched) console.log(`  ${icon[st.severity]} ${spectrumLabel(sp).padEnd(16)} ${st.headline}`);
  }
  const top = allFindings(report).filter((f) => f.severity === 'critical').slice(0, 5);
  if (top.length) console.log(`\n  ${tr('Critique :', 'Critical:')}\n${top.map((f) => `   - ${f.title}${f.file ? ` (${f.file})` : ''}`).join('\n')}`);
  console.log(`\n→ ${out}\n`);
}

async function cmdReport(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string' }, head: { type: 'string' }, out: { type: 'string' }, json: { type: 'string' },
      markdown: { type: 'string' }, url: { type: 'string' }, pr: { type: 'string' }, title: { type: 'string' },
      'shots-base': { type: 'string' }, 'shots-head': { type: 'string' }, 'no-merge-base': { type: 'boolean' },
      'fail-on': { type: 'string' }, open: { type: 'boolean' }, quiet: { type: 'boolean' }, lang: { type: 'string' },
    },
  });
  const root = repoRoot(cwd);
  const gh = githubEvent();
  const config = parseConfig(readWorking(root)(CONFIG_FILE));
  useLang(values.lang, config.lang ?? 'fr');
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
    if (!RISK_ORDER.includes(failOn)) fail(tr(`--fail-on : niveau inconnu « ${failOn} »`, `--fail-on: unknown level “${failOn}”`));
    if (RISK_ORDER.indexOf(report.summary.risk.level) >= RISK_ORDER.indexOf(failOn)) {
      console.error(tr(`✖ Risque ${riskLabel(report.summary.risk.level)} ≥ seuil ${riskLabel(failOn)}`, `✖ Risk ${riskLabel(report.summary.risk.level)} ≥ threshold ${riskLabel(failOn)}`));
      process.exitCode = 2;
    }
  }
}

function copyTemplate(root: string, from: URL, to: string, force?: boolean, transform = (t: string) => t) {
  const dest = path.join(root, to);
  if (existsSync(dest) && !force) return console.log(tr(`  · ${to} existe déjà (--force pour écraser)`, `  · ${to} already exists (--force to overwrite)`));
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, transform(readFileSync(from, 'utf8')));
  console.log(`  ✔ ${to}`);
}

function cmdInit(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { force: { type: 'boolean' }, github: { type: 'boolean' }, skill: { type: 'boolean' }, lang: { type: 'string' } } });
  const root = repoRoot(cwd);
  const lang = useLang(values.lang, parseConfig(readWorking(root)(CONFIG_FILE)).lang ?? systemLang());
  const files = workingFiles(root);
  const extraFiles = [
    ...(values.github ? ['.github/workflows/diffboard.yml'] : []),
    ...(values.skill ? [CLAUDE_SKILL_FILE, AGENTS_SKILLS_FILE] : []),
  ];
  const mapFiles = extraFiles.length ? [...new Set([...files, ...extraFiles])].sort() : files;
  const read = readWorking(root);
  const stack = detectStack(mapFiles, read);
  const map = detectMap(mapFiles, read);
  console.log(tr(`\nDiffBoard · initialisation de la cartographie (${files.length} fichiers)\n`, `\nDiffBoard · initializing the project map (${files.length} files)\n`));
  console.log(`  Stack     : ${[...stack.frameworks, ...stack.databases, ...stack.apis].join(', ') || '—'}`);
  console.log(`  ${tr('Langages  :', 'Languages:')} ${stack.languages.map((l) => `${l.name} (${l.files})`).join(', ') || '—'}`);
  console.log(`  Modules   : ${map.modules.length} · ${tr('couches :', 'layers:')} ${map.layers.map((l) => l.id).join(', ')}\n`);

  const mapFile = path.join(root, MAP_FILE);
  if (existsSync(mapFile) && !values.force) console.log(tr(`  · ${MAP_FILE} existe déjà (--force pour écraser, ou « diffboard map --update »)`, `  · ${MAP_FILE} already exists (--force to overwrite, or “diffboard map --update”)`));
  else {
    mkdirSync(path.dirname(mapFile), { recursive: true });
    writeFileSync(mapFile, renderMapYaml(map, stack));
    console.log(`  ✔ ${MAP_FILE}`);
  }
  // Modèles commentés dans la langue choisie (templates/en/ pour l'anglais).
  const templates = lang === 'en' ? '../templates/en/' : '../templates/';
  copyTemplate(root, new URL(`${templates}config.yml`, import.meta.url), CONFIG_FILE, values.force, (t) => t.replace(/# lang: \w+/, `lang: ${lang}`));
  if (values.github) copyTemplate(root, new URL(`${templates}github-workflow.yml`, import.meta.url), '.github/workflows/diffboard.yml', values.force);
  if (values.skill) {
    copyTemplate(root, new URL('../skills/diffboard-map/SKILL.md', import.meta.url), CLAUDE_SKILL_FILE, values.force);
    const agentsDest = path.join(root, AGENTS_SKILLS_FILE);
    const merged = mergeAgentsSkillsConfig(existsSync(agentsDest) ? readFileSync(agentsDest, 'utf8') : undefined, values.force);
    if (merged.changed) {
      mkdirSync(path.dirname(agentsDest), { recursive: true });
      writeFileSync(agentsDest, merged.text);
      console.log(`  ✔ ${AGENTS_SKILLS_FILE}`);
    } else console.log(tr(`  · ${AGENTS_SKILLS_FILE} référence déjà .claude/skills`, `  · ${AGENTS_SKILLS_FILE} already references .claude/skills`));
  }
  // Lancé par `npx` : la commande `diffboard` n'est pas installée, on rappelle la forme npx.
  const bin = process.env.npm_command === 'exec' ? 'npx --yes diffboard' : 'diffboard';
  const steps = [
    tr(
      `Relisez ${MAP_FILE} : noms, descriptions, couches, zones critiques, règles.\n     Astuce : demandez à votre agent « enrichis la cartographie DiffBoard » (${values.skill ? 'skill diffboard-map' : 'init --skill'}).`,
      `Review ${MAP_FILE}: names, descriptions, layers, critical areas, rules.\n     Tip: ask your agent to “enrich the DiffBoard map” (${values.skill ? 'diffboard-map skill' : 'init --skill'}).`,
    ),
    `${bin} map            → ${tr('vérifie la couverture', 'checks coverage')}`,
    `${bin} report --open  → ${tr('rapport de la branche courante', 'report of the current branch')}`,
  ];
  if (values.github) {
    steps.push(
      `git add .diffboard .github/workflows/diffboard.yml && git commit -m "ci: DiffBoard"\n     ${tr('puis poussez et ouvrez une PR : le rapport et le commentaire arrivent en 1 à 2 minutes.', 'then push and open a PR: the report and comment arrive within 1 to 2 minutes.')}`,
      tr(
        'Dépôt public : après la première exécution, Settings → Pages → Deploy from a branch → gh-pages / (root).\n     Dépôt privé : rien à faire, le rapport est joint en artefact de l’exécution.',
        'Public repository: after the first run, Settings → Pages → Deploy from a branch → gh-pages / (root).\n     Private repository: nothing to do, the report is attached as a run artifact.',
      ),
    );
  } else steps.push(`${bin} init --github  → ${tr('ajoute le workflow GitHub Actions (rapport + commentaire sur chaque PR)', 'adds the GitHub Actions workflow (report + comment on every PR)')}`);
  console.log(`\n${tr('Prochaines étapes', 'Next steps')}\n${steps.map((t, i) => `  ${i + 1}. ${t}`).join('\n')}\n`);
}

function cmdMap(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { update: { type: 'boolean' } } });
  const root = repoRoot(cwd);
  useLang(undefined, parseConfig(readWorking(root)(CONFIG_FILE)).lang ?? systemLang());
  // Les fichiers de DiffBoard lui-même ne font pas partie de la cartographie.
  const files = workingFiles(root).filter((f) => !f.startsWith('.diffboard/'));
  const read = readWorking(root);
  const mapFile = path.join(root, MAP_FILE);
  if (!existsSync(mapFile)) fail(tr(`${MAP_FILE} introuvable : lancez « diffboard init ».`, `${MAP_FILE} not found: run “diffboard init”.`));
  const text = readFileSync(mapFile, 'utf8');
  const map = validateMap(YAML.parse(text));

  if (values.update) {
    const covered = (f: string) => map.modules.some((m) => picomatch(m.paths.flatMap((g) => (/[*?{[]/.test(g) ? [g] : [g, `${g}/**`])), { dot: true })(f));
    const uncovered = files.filter((f) => !covered(f));
    const detected = detectMap(uncovered, read).modules.filter((m) => !map.modules.some((x) => x.id === m.id));
    if (!detected.length) return console.log(tr('✔ Cartographie à jour : tous les répertoires sont couverts.', '✔ Map up to date: every directory is covered.'));
    const doc = YAML.parseDocument(text);
    for (const m of detected) (doc.get('modules') as YAML.YAMLSeq).add(doc.createNode({ ...m, description: '' }));
    writeFileSync(mapFile, doc.toString({ lineWidth: 120 }));
    console.log(`✔ ${detected.length} ${tr('module(s) ajouté(s) :', 'module(s) added:')} ${detected.map((m) => m.id).join(', ')}`);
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
  for (const m of loaded.modules) if (m.layer && !layers.has(m.layer)) errors.push(tr(`module « ${m.id} » : couche inconnue « ${m.layer} »`, `module “${m.id}”: unknown layer “${m.layer}”`));
  for (const r of loaded.rules) for (const end of [r.from, r.to]) if (!layers.has(end) && !ids.has(end)) errors.push(tr(`règle ${r.from} → ${r.to} : « ${end} » n'est ni une couche ni un module`, `rule ${r.from} → ${r.to}: “${end}” is neither a layer nor a module`));

  console.log(`\n${tr('Cartographie', 'Map')} · ${loaded.modules.length} modules · ${files.length} ${tr('fichiers', 'files')}\n`);
  for (const m of loaded.modules) {
    const n = counts.get(m.id) ?? 0;
    console.log(`  ${n ? ' ' : '!'} ${m.id.padEnd(28)} ${String(n).padStart(5)}  ${m.layer ?? '—'}${m.critical ? tr(' · critique', ' · critical') : ''}${m.description ? '' : tr(' · sans description', ' · no description')}`);
  }
  const pct = files.length ? Math.round(((files.length - unmapped) / files.length) * 100) : 100;
  console.log(tr(`\n  Couverture : ${pct} % (${unmapped} fichier(s) hors cartographie)`, `\n  Coverage: ${pct}% (${unmapped} file(s) outside the map)`));
  if (unmapped) console.log(tr('  → « diffboard map --update » pour ajouter les répertoires manquants', '  → “diffboard map --update” to add the missing directories'));
  if (errors.length) fail(`\n${errors.map((e) => `  ✖ ${e}`).join('\n')}`);
  console.log('');
}

async function cmdCapture(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { url: { type: 'string' }, out: { type: 'string' }, routes: { type: 'string' }, from: { type: 'string' } } });
  const root = repoRoot(cwd);
  const config = parseConfig(readWorking(root)(CONFIG_FILE));
  const baseUrl = values.url ?? config.ui.baseUrl;
  if (!baseUrl) fail(tr('URL de l’application requise : --url ou ui.baseUrl dans .diffboard/config.yml', 'Application URL required: --url or ui.baseUrl in .diffboard/config.yml'));
  if (!values.out) fail(tr('--out requis', '--out required'));
  const { capture } = await import('./capture.js');
  const { routesToCapture } = await import('./analyzers/ui.js');
  // Priorité : --routes, puis ui.routes, puis routes impactées (--from). ui.params et ui.maxRoutes s'appliquent dans tous les cas.
  const explicit = values.routes?.split(',').map((r) => r.trim()).filter(Boolean);
  const ui = values.from ? (JSON.parse(readFileSync(path.resolve(cwd, values.from), 'utf8')) as Report).ui : { routes: [] };
  let routes = routesToCapture(ui, { ...config.ui, routes: explicit?.length ? explicit : config.ui.routes });
  if (!routes.length) routes = ['/'];
  const manifest = await capture({ baseUrl, routes, outDir: path.resolve(cwd, values.out), config: config.ui });
  const errors = manifest.entries.filter((e) => e.error);
  console.log(`✔ ${manifest.entries.length - errors.length} ${tr('capture(s)', 'screenshot(s)')} → ${values.out}`);
  for (const e of errors) console.warn(`  ⚠ ${e.route} @${e.viewport} : ${e.error}`);
}

async function cmdComment(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { body: { type: 'string' }, pr: { type: 'string' }, repo: { type: 'string' } } });
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (!token) fail(tr('GITHUB_TOKEN (ou GH_TOKEN) requis', 'GITHUB_TOKEN (or GH_TOKEN) required'));
  if (!values.body) fail(tr('--body <fichier.md> requis', '--body <file.md> required'));
  const pr = Number(values.pr ?? githubEvent().pr?.number);
  const repo = values.repo ?? process.env.GITHUB_REPOSITORY;
  if (!pr || !repo) fail(tr('--pr et --repo requis hors GitHub Actions', '--pr and --repo required outside GitHub Actions'));
  const { upsertComment } = await import('./github.js');
  const url = await upsertComment({ token, repo, pr, body: readFileSync(path.resolve(cwd, values.body), 'utf8'), apiUrl: process.env.GITHUB_API_URL });
  console.log(`✔ ${tr('Commentaire publié :', 'Comment posted:')} ${url}`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  setLang(systemLang()); // messages ; `report`, `init` et `map` appliquent ensuite --lang ou la config
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
  } catch {
    fail(tr('git est introuvable dans le PATH', 'git not found in PATH'));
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
      return console.log(tr(HELP_FR, HELP_EN));
    default:
      fail(tr(`Commande inconnue « ${command} ».\n\n${HELP_FR}`, `Unknown command “${command}”.\n\n${HELP_EN}`));
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
