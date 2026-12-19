#!/usr/bin/env node
// Generates a demo repository, its screenshots (if Playwright is available) and its report.
//   npm run demo            → .diffboard-out/demo-report/index.html + viewer/public/dev-report.json
//   npm run demo -- --no-shots   (without screenshots)
//   npm run demo -- --out docs/demo
//   npm run demo -- --scenario aws   (Terraform AWS monorepo: .diffboard-out/demo-report-aws/)
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
// --work: isolated working folder (allows several runs in parallel).
const WORK = path.resolve(ROOT, opt('--work') ?? '.diffboard-out');
const isDefaultWork = !opt('--work');
// Datasets: “shop” (web application, every spectrum) or “aws” (Terraform AWS monorepo).
const SCENARIO = opt('--scenario') ?? 'shop';
const fx = await import(SCENARIO === 'aws' ? './demo-fixture-aws.mjs' : './demo-fixture.mjs');
const { base, head, demoSite } = fx;
const suffix = SCENARIO === 'shop' ? '' : `-${SCENARIO}`;
const TITLE = fx.title ?? 'Discounts and payment in installments';
const PR = String(fx.prNumber ?? 42);
const REPO = path.join(WORK, `demo-repo${suffix}`);
const OUT = path.resolve(ROOT, opt('--out') ?? path.join(WORK, `demo-report${suffix}`));
const withShots = !args.includes('--no-shots') && !!demoSite;

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'AI Agent',
  GIT_AUTHOR_EMAIL: 'agent@acme.test',
  GIT_COMMITTER_NAME: 'AI Agent',
  GIT_COMMITTER_EMAIL: 'agent@acme.test',
  GIT_CONFIG_NOSYSTEM: '1',
};
const git = (...a) => execFileSync('git', a, { cwd: REPO, env, stdio: 'pipe' }).toString();
const commit = (msg, date) => {
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', msg, '--date', date);
};

function write(dir, files) {
  for (const [p, content] of Object.entries(files)) {
    const abs = path.join(dir, p);
    if (content === null) rmSync(abs, { force: true });
    else {
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
  }
}

// ── 1. Git repository: main (base) → feature/discounts (head, 3 commits) ──
rmSync(REPO, { recursive: true, force: true });
mkdirSync(REPO, { recursive: true });
git('init', '-q', '-b', 'main');
git('remote', 'add', 'origin', fx.remote ?? 'https://github.com/acme/acme-shop.git');
write(REPO, base);
git('add', '-A');
env.GIT_COMMITTER_DATE = '2026-11-20T09:00:00Z';
commit('Shop v1.4', '2026-11-20T09:00:00Z');
git('checkout', '-q', '-b', fx.branch ?? 'feature/discounts-split-payment');
const steps = fx.steps ?? [
  ['feat(db): discounts and split payment', (p) => /prisma|db\/|generated/.test(p)],
  ['feat: discount services and API', (p) => /services|app\/api|openapi|\.env|locales/.test(p)],
  ['feat(ui): show discounts, choose installments, update deps', () => true],
];
steps.forEach(([msg, pick], i) => {
  write(REPO, Object.fromEntries(Object.entries(head).filter(([p]) => pick(p))));
  git('add', '-A');
  const date = `2026-11-2${7 + Math.floor(i / 2)}T1${i}:30:00Z`;
  env.GIT_COMMITTER_DATE = date;
  try {
    commit(msg, date);
  } catch {
    /* nothing to commit */
  }
});

// ── 2. Screenshots (base/head) of a static mini-site ──
const tsx = path.join(ROOT, 'node_modules/.bin/tsx');
// PR description written “by the agent”: simulated GitHub event, as in CI.
const eventPath = path.join(WORK, `demo-event${suffix}.json`);
writeFileSync(eventPath, JSON.stringify({ pull_request: { number: Number(PR), title: TITLE, body: fx.body, user: { login: 'ai-agent' } } }));
const cliEnv = { ...process.env, GITHUB_EVENT_PATH: fx.body ? eventPath : '' };
const cli = (...a) => execFileSync(tsx, [path.join(ROOT, 'src/cli.ts'), ...a], { cwd: REPO, stdio: 'inherit', env: cliEnv });
// Asynchronous: the demo HTTP server lives in this process and must be able to answer during the capture.
const cliAsync = async (...a) => {
  const { stdout, stderr } = await promisify(execFile)(tsx, [path.join(ROOT, 'src/cli.ts'), ...a], { cwd: REPO, env: cliEnv });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
};

function serve(files) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/|\/$/g, '');
      const file = files[url ? `${url}/index.html` : 'index.html'] ?? files[url];
      res.writeHead(file ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
      res.end(file ?? 'Not found');
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const shots = { base: path.join(WORK, 'shots/base'), head: path.join(WORK, 'shots/head') };
let shotArgs = [];
if (withShots) {
  try {
    const routesJson = path.join(WORK, 'routes.json');
    cli('report', '--out', path.join(WORK, 'pre'), '--json', routesJson, '--quiet', '--title', TITLE);
    for (const version of ['base', 'head']) {
      rmSync(shots[version], { recursive: true, force: true });
      const server = await serve(demoSite(version));
      const url = `http://127.0.0.1:${server.address().port}`;
      try {
        await cliAsync('capture', '--url', url, '--out', shots[version], '--from', routesJson);
      } finally {
        server.close();
      }
    }
    shotArgs = ['--shots-base', shots.base, '--shots-head', shots.head];
  } catch (err) {
    console.warn(`⚠ Screenshots skipped (${err.message.split('\n')[0]}). Install Playwright: npx playwright install chromium`);
  }
}

// ── 3. Rapport ──
rmSync(OUT, { recursive: true, force: true });
const json = path.join(WORK, `demo-report${suffix}.json`);
const md = path.join(WORK, `demo-comment${suffix}.md`);
const pagesUrl = `https://acme.github.io/${(fx.remote ?? 'acme-shop').replace(/^.*\/|\.git$/g, '')}/diffboard/pr-${PR}/`;
cli('report', '--out', OUT, '--json', json, '--markdown', md, '--pr', PR, '--title', TITLE, '--url', pagesUrl, ...shotArgs);

// Dev mode data of the viewer (npm run dev) + screenshots served by Vite.
if (isDefaultWork && SCENARIO === 'shop') {
  mkdirSync(path.join(ROOT, 'viewer/public'), { recursive: true });
  copyFileSync(json, path.join(ROOT, 'viewer/public/dev-report.json'));
  if (existsSync(path.join(OUT, 'shots'))) cpSync(path.join(OUT, 'shots'), path.join(ROOT, 'viewer/public/shots'), { recursive: true });
}
console.log(`PR comment: ${path.relative(ROOT, md)}`);
console.log(readFileSync(md, 'utf8').split('\n').slice(0, 4).join('\n'));
