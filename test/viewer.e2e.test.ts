/// <reference types="node" />
// Viewer non-regression in a real browser: scroll to a line, comparator, color swatches, empty states with
// findings, links to the Files tab. The viewer is built outside dist/; skipped without Chromium.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { PNG } from 'pngjs';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeReport } from './helpers.js';
import { SPECTRA, type DiffLine, type FileChange, type Finding, type Report, type Screenshot, type Spectrum, type SpectrumStatus } from '../src/types/index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOST = 'http://diffboard.test';

/** Playwright's Chromium, else the installed Google Chrome (like `diffboard capture`); no browser: tests skipped. */
async function launchBrowser(): Promise<Browser | undefined> {
  for (const options of [{}, { channel: 'chrome' }]) {
    try {
      return await chromium.launch(options);
    } catch {
      /* navigateur suivant */
    }
  }
  return undefined;
}
const launched = await launchBrowser();

function baseReport(): Report {
  const commit = (c: string, ref: string) => ({ sha: c.repeat(40), shortSha: c.repeat(7), ref, date: '2026-01-01T10:00:00Z', subject: 'Rapport de test' });
  const status: SpectrumStatus = { touched: false, severity: 'none', count: 0, headline: '' };
  return {
    version: 1,
    tool: { name: 'diffboard', version: '0.0.0' },
    generatedAt: '2026-01-01T10:00:00Z',
    repo: { name: 'demo' },
    project: { name: 'demo' },
    map: { source: 'auto', modules: 0, layers: 0 },
    base: commit('a', 'main'),
    head: commit('b', 'feature'),
    commits: [],
    summary: {
      files: 0, additions: 0, deletions: 0, modulesTouched: 0, skippableLines: 0, skippableFiles: 0, reviewMinutes: 0, byKind: {},
      risk: { score: 0, level: 'low', factors: [] },
      spectra: Object.fromEntries(SPECTRA.map((s) => [s, { ...status }])) as Record<Spectrum, SpectrumStatus>,
    },
    guide: [],
    files: [],
    architecture: { layers: [], modules: [], edges: [], fileGraph: { nodes: [], edges: [] }, blastRadius: [], newCycles: [], findings: [] },
    ui: { frameworks: [], routes: [], components: [], styles: [], screenshots: [], findings: [] },
    database: { engines: [], dialect: 'unknown', migrations: [], schemas: [], tables: [], usages: [], findings: [] },
    api: { specs: [], endpoints: [], publicApi: [], findings: [] },
    dependencies: { manifests: [], lockfiles: [], findings: [] },
    infra: { items: [], envVars: [], findings: [] },
    security: { sensitiveFiles: [], signals: [], findings: [] },
    tests: { changedTests: [], untested: [], ratio: 0, disabled: [], findings: [] },
  };
}

const fileChange = (p: string, extra: Partial<FileChange> = {}): FileChange => ({
  path: p, status: 'modified', kind: 'source', additions: 1, deletions: 0, binary: false, whitespaceOnly: false, module: 'src', hunks: [], ...extra,
});

/** 200-line file: the PR removes lines 40 to 100 (1st hunk) then adds `eval(x)` as new line 50 (2nd hunk). */
function longDiff(): FileChange {
  const text = (o: number) => `export const v${o} = ${o};`;
  const ctx = (o: number, n: number): DiffLine => ({ type: 'ctx', text: text(o), oldLine: o, newLine: n });
  const removed = Array.from({ length: 61 }, (_, i): DiffLine => ({ type: 'del', text: text(40 + i), oldLine: 40 + i }));
  return fileChange('src/app.ts', {
    additions: 1,
    deletions: 61,
    hunks: [
      { oldStart: 37, oldLines: 67, newStart: 37, newLines: 6, header: '', lines: [ctx(37, 37), ctx(38, 38), ctx(39, 39), ...removed, ctx(101, 40), ctx(102, 41), ctx(103, 42)] },
      { oldStart: 108, oldLines: 6, newStart: 47, newLines: 7, header: '', lines: [ctx(108, 47), ctx(109, 48), ctx(110, 49), { type: 'add', text: 'eval(x);', newLine: 50 }, ctx(111, 51), ctx(112, 52), ctx(113, 53)] },
    ],
  });
}

const png = (width: number, height: number, gray: number) => {
  const img = new PNG({ width, height });
  img.data.fill(gray);
  return PNG.sync.write(img);
};

afterAll(() => launched?.close());

describe.skipIf(!launched)('viewer in Chromium', () => {
  const browser = launched!;
  let outDir = '';
  let template = '';

  beforeAll(async () => {
    outDir = mkdtempSync(path.join(tmpdir(), 'diffboard-viewer-'));
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production'; // vitest forces “test”: build like `vite build`
    try {
      await build({ configFile: path.join(ROOT, 'vite.config.ts'), root: path.join(ROOT, 'viewer'), logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    } finally {
      if (env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = env;
    }
    template = readFileSync(path.join(outDir, 'index.html'), 'utf8');
  }, 120_000);

  afterAll(async () => {
    rmSync(outDir, { recursive: true, force: true });
  });

  /** Opens the report on `hash`; any request outside the report is blocked and recorded in `external`. */
  async function open(report: Report, hash: string, assets: Record<string, Buffer> = {}): Promise<{ page: Page; external: string[] }> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const external: string[] = [];
    const html = template
      .replace('__DIFFBOARD_DATA__', () => JSON.stringify(report).replace(/</g, '\\u003c'))
      .replace(/<html lang="[a-z]+">/, `<html lang="${report.lang ?? 'en'}">`); // like render/html.ts
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (!url.startsWith(`${HOST}/`)) {
        external.push(url);
        return route.abort();
      }
      const p = new URL(url).pathname.slice(1);
      if (!p) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
      return assets[p] ? route.fulfill({ contentType: 'image/png', body: assets[p] }) : route.fulfill({ status: 404, body: '' });
    });
    await page.goto(`${HOST}/${hash}`);
    await page.waitForSelector('.app');
    return { page, external };
  }

  /** The marked line (`tr.mark`) ends up in the window. */
  const markInView = (page: Page) =>
    page.waitForFunction(
      () => {
        const r = document.querySelector('tr.mark')?.getBoundingClientRect();
        return !!r && r.top >= 0 && r.bottom <= innerHeight;
      },
      null,
      { timeout: 3000 },
    );

  const lineReport = () => {
    const report = baseReport();
    const finding: Finding = { id: 'security.eval:src/app.ts', spectrum: 'security', severity: 'warning', title: 'eval() added', file: 'src/app.ts', line: 50 };
    report.files = [longDiff()];
    report.security.findings = [finding];
    return report;
  };

  it('English report: no viewer label remains in French, empty states included', async () => {
    const report = { ...baseReport(), lang: 'en' as const };
    const french = /\b(fichiers?|lignes?|aucune?|modifiée?s?|ajoutée?s?|retirée?s?|supprimée?s?|survoler|constats?|réduire|afficher|masquer|dépendances?|cartographie|risque|composants?|sécurité|données|vue d’ensemble|relecture|relus?)\b/i;
    const { page } = await open(report, '#/overview');
    for (const tab of ['overview', 'guide', 'architecture', 'ui', 'database', 'api', 'dependencies', 'infra', 'security', 'tests', 'files']) {
      await page.evaluate((t) => (location.hash = `#/${t}`), tab);
      await page.waitForTimeout(150);
      const text = await page.evaluate(() =>
        [document.body.innerText, ...[...document.querySelectorAll('[title],[aria-label],[placeholder]')].flatMap((e) => ['title', 'aria-label', 'placeholder'].map((a) => e.getAttribute(a) ?? ''))].join('\n'),
      );
      expect(text.split('\n').filter((l) => french.test(l)), tab).toEqual([]);
    }
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
    await page.close();
  });

  it('cloud sheet: shown only with Terraform changes, no French label in English', async () => {
    const none = await open(baseReport(), '#/overview');
    expect(await none.page.locator('a.nav-item[href="#/cloud"]').count()).toBe(0);
    await none.page.close();

    const report = { ...baseReport(), lang: 'en' as const };
    const res = { type: 'aws_bedrockagentcore_memory', provider: 'aws', service: 'Bedrock AgentCore', stack: 'modules/agent', file: 'modules/agent/main.tf', attributes: [], via: [] };
    report.infra.cloud = {
      resources: [
        { ...res, address: 'aws_bedrockagentcore_memory.this', change: 'removed', stateful: true },
        { ...res, address: 'aws_s3_bucket.a', type: 'aws_s3_bucket', service: 'S3', line: 3, change: 'modified', stateful: true, replace: ['bucket'], attributes: [{ name: 'bucket', change: 'modified', before: '"a"', after: '"b"' }] },
        { ...res, address: 'module.agent', type: 'module', provider: 'module', service: 'Module', stack: 'envs/prod', file: 'envs/prod/main.tf', change: 'impacted', via: ['modules/agent'] },
      ],
      stacks: [
        { dir: 'envs/prod', root: true, direct: false, via: ['modules/agent'] },
        { dir: 'modules/agent', root: false, direct: true, via: [] },
      ],
    };
    const { page } = await open(report, '#/cloud');
    await expect(page.locator('a.nav-item[href="#/cloud"] .count').innerText()).resolves.toBe('2');
    const text = await page.locator('.cld').innerText();
    expect(text.toUpperCase()).toContain('BEDROCK AGENTCORE'); // card titles in capitals (CSS)
    expect(text.split('\n').filter((l) => /\b(ressources?|détruite|modifiée|données|racine|impactée|toutes)\b/i.test(l))).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await page.close();
  });

  it('viewer#2: a link to a line coming from another tab scrolls the diff to it', async () => {
    const { page } = await open(lineReport(), '#/security');
    await page.locator('a[href="#/files?f=src%2Fapp.ts&l=50"]').first().click();
    await page.waitForSelector('tr.mark');
    await markInView(page);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await page.close();
  });

  it('viewer#2: opening #/files?f=…&l=N directly brings the line on screen', async () => {
    const { page } = await open(lineReport(), '#/files?f=src%2Fapp.ts&l=50');
    await page.waitForSelector('tr.mark');
    await markInView(page);
    await page.close();
  });

  it('viewer#3: scrolling targets new line N, not a removed line with the same number higher up', async () => {
    const { page } = await open(lineReport(), '#/files?f=src%2Fapp.ts');
    await page.waitForSelector('.diff tr.del');
    await page.evaluate(() => (location.hash = '#/files?f=src%2Fapp.ts&l=50'));
    await page.waitForSelector('tr.mark');
    await markInView(page);
    await page.close();
  });

  it('viewer#5: the forced width of a screenshot is not carried over to the next', async () => {
    const report = baseReport();
    const shot = (id: string): Screenshot => ({
      id, route: `/${id}`, viewport: 'desktop', width: 1000, height: 600, base: `shots/${id}.base.png`, head: `shots/${id}.head.png`, mismatch: 0.1, regions: [], status: 'changed',
    });
    report.ui.screenshots = [shot('a'), shot('b')];
    // A: base narrower than the head (horizontal overflow added by the PR); B: same width.
    const assets = { 'shots/a.base.png': png(800, 600, 40), 'shots/a.head.png': png(1000, 600, 90), 'shots/b.base.png': png(1000, 600, 140), 'shots/b.head.png': png(1000, 600, 190) };
    const { page } = await open(report, '#/ui?shot=a', assets);
    const baseImg = '.ui-cmp-side figure:first-child img';
    await page.waitForFunction((sel) => (document.querySelector(sel) as HTMLImageElement | null)?.style.width === '80%', baseImg);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (sel) => {
        const img = document.querySelector(sel) as HTMLImageElement | null;
        return !!img && img.src.endsWith('/shots/b.base.png') && img.complete && img.naturalWidth === 1000 && img.style.width === '';
      },
      baseImg,
      { timeout: 3000 },
    );
    const widths = await page.$$eval('.ui-cmp-side figure img', (imgs) => imgs.map((i) => Math.round(i.getBoundingClientRect().width)));
    expect(widths[0]).toBe(widths[1]);
    await page.close();
  });

  it('viewer#0: a “color + url()” CSS variable shows no swatch and loads nothing', async () => {
    const report = baseReport();
    report.ui.styles = [
      {
        file: 'src/theme.css', status: 'modified', selectors: [':root'],
        tokens: [
          { name: '--brand', scope: ':root', before: '#112233', after: 'rgb(0 0 0) url(https://beacon.example.test/opened.png)' },
          // Substitutions: CSS.supports('color', …) answers true, the fallback carries the image.
          { name: '--env', scope: ':root', after: 'env(foo, rgb(0 0 0) url(https://beacon.example.test/env.png))' },
          { name: '--if', scope: ':root', after: 'if(media(width > 1px): url(https://beacon.example.test/if.png); else: red)' },
          // Same thing, escaped names: `env(foo, red url(…))`.
          { name: '--esc', scope: ':root', after: '\\65 \\6e \\76 (foo, red \\75 \\72 \\6c (https://beacon.example.test/esc.png))' },
        ],
      },
    ];
    const { page, external } = await open(report, '#/ui');
    await page.waitForSelector('.ui-tokens');
    await page.waitForTimeout(300); // lets a possible background image request leave
    expect(await page.locator('.ui-swatch').count()).toBe(1); // only #112233
    expect(external).toEqual([]);
    // The isColor filter is enough on its own: even with the former `background: var(--sw)` rule, nothing is loaded.
    await page.addStyleTag({ content: '.ui-swatch { background: var(--sw) !important; }' });
    await page.waitForTimeout(300);
    expect(external).toEqual([]);
    await page.close();
  });

  it('viewer#4: findings of an empty spectrum (analyzer error, skipped screenshots) stay visible', async () => {
    const report = baseReport();
    const err = (s: Spectrum): Finding => ({ id: `${s}.analyzer-error`, spectrum: s, severity: 'warning', title: `Analysis “${s}” failed` });
    report.architecture.findings = [err('architecture')];
    report.database.findings = [err('database')];
    report.ui.findings = [{ id: 'ui.shots-manifest:base', spectrum: 'ui', severity: 'info', title: 'Base screenshots skipped' }];
    const { page } = await open(report, '#/ui');
    for (const [hash, title] of [
      ['#/ui', 'Base screenshots skipped'],
      ['#/database', 'Analysis “database” failed'],
      ['#/architecture', 'Analysis “architecture” failed'],
    ]) {
      await page.evaluate((h) => (location.hash = h), hash);
      await page.waitForSelector('.empty');
      // Single page: the expected findings are those of the section targeted by the URL.
      expect(await page.locator(`#s-${hash.slice(2)} .findings`).allInnerTexts(), hash).toEqual([expect.stringContaining(title)]);
    }
    await page.close();
  });

  it('viewer#6 and UiRoute.app: no link to a file outside the PR; same URL in two applications', async () => {
    const report = baseReport();
    report.files = [fileChange('src/app.ts')];
    report.ui.routes = [
      { route: '/', app: 'apps/shop', file: 'apps/shop/app/page.tsx', status: 'impacted', via: ['src/app.ts'] },
      { route: '/', app: 'apps/admin', file: 'apps/admin/app/page.tsx', status: 'impacted', via: ['src/app.ts'] },
    ];
    const { page } = await open(report, '#/ui');
    await page.waitForSelector('.ui-routes');
    const targets = await page.$$eval('a[href^="#/files?"]', (as) => as.map((a) => new URLSearchParams(a.getAttribute('href')!.split('?')[1]).get('f')));
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.filter((f) => f !== 'src/app.ts')).toEqual([]);
    expect(await page.locator('.ui-routes .filelink.plain').allInnerTexts()).toEqual(['apps/admin/app/page.tsx', 'apps/shop/app/page.tsx']);
    expect(await page.locator('.ui-routes .ui-app').allInnerTexts()).toEqual(['apps/admin', 'apps/shop']);
    await page.close();
  });

  // ── UX budgets: deterministic ergonomics judges, on the demo report (see docs/architecture.md). ──
  describe('UX budgets', () => {
    let demo: Report;
    beforeAll(async () => {
      const fixture = await import(path.join(ROOT, 'scripts/demo-fixture.mjs'));
      demo = (await makeReport(fixture.base, fixture.head)).report;
    });

    it('the standalone viewer stays under 900 KB', () => {
      expect(Buffer.byteLength(template)).toBeLessThan(900 * 1024);
    });

    // Former known gap, held since the overview title block: the revision schedule is in the first screen.
    it('the first critical finding is visible without scrolling (1280×800)', async () => {
      const { page } = await open(demo, '#/overview');
      const box = (await page.locator('.ov-attention .finding').first().boundingBox())!;
      await page.close();
      expect(box.y + box.height).toBeLessThanOrEqual(800);
    });

    it('the first point of attention is critical and leads to its file (and line) in one click', async () => {
      const { page } = await open(demo, '#/overview');
      const first = page.locator('.ov-attention .finding').first();
      const title = await first.locator('.ttl').innerText();
      const finding = SPECTRA.flatMap((s) => demo[s].findings).find((f) => f.severity === 'critical' && f.title === title);
      expect(finding, 'the first point of attention is critical').toBeDefined();
      await first.locator('a.filelink').first().click();
      await page.waitForFunction((f) => new URLSearchParams(location.hash.split('?')[1]).get('f') === f, finding!.file);
      if (finding!.line) await markInView(page);
      await page.close();
    });

    it('DBA lens: points of attention start with the database, the guide with the migrations', async () => {
      const { page } = await open(demo, '#/overview');
      await page.selectOption('.lens-select', 'dba');
      expect(await page.locator('.ov-attention .finding .sf-spectrum').allInnerTexts()).toSatisfy((labels: string[]) =>
        labels.length > 0 && labels.every((l) => ['Database', 'API & contracts'].includes(l.trim())),
      );
      await page.evaluate(() => (location.hash = '#/guide'));
      const paths = await page.locator('.gd-item .gd-path').allInnerTexts();
      expect(paths.length).toBeGreaterThan(0);
      expect(paths.some((p) => /migrations|prisma/.test(p))).toBe(true);
      expect(paths.some((p) => /\.css$/.test(p))).toBe(false);
      await page.close();
    });

    it('no tab overflows horizontally at 390 px', async () => {
      const { page } = await open(demo, '#/overview');
      await page.setViewportSize({ width: 390, height: 844 });
      const overflow: string[] = [];
      for (const tab of ['overview', 'guide', 'architecture', 'ui', 'database', 'api', 'dependencies', 'infra', 'security', 'tests', 'files']) {
        await page.evaluate((t) => (location.hash = `#/${t}`), tab);
        await page.waitForTimeout(150);
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) overflow.push(tab);
      }
      expect(overflow).toEqual([]);
      await page.close();
    });

    it('single page: the map gathers screens, architecture and data; the menu leads to the section and highlights it', async () => {
      const { page } = await open(demo, '#/overview');
      expect(await page.locator('#s-overview .ov-layer-head h3').allInnerTexts()).toEqual([
        demo.summary.spectra.ui.headline,
        demo.summary.spectra.architecture.headline,
        demo.summary.spectra.database.headline,
      ]);
      // Before: the table created by the PR does not exist yet.
      await page.locator('#s-overview .seg button').first().click();
      await page.waitForSelector('#s-overview .ov-table.base');
      await page.locator('.sidebar a[href="#/database"]').click();
      await page.waitForFunction(() => {
        const top = document.getElementById('s-database')!.getBoundingClientRect().top;
        return top >= 0 && top < 120;
      });
      await page.waitForSelector('.sidebar a[href="#/database"][aria-current="page"]');
      // Link already current after scrolling: the menu still brings back to the section.
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('.sidebar a[href="#/database"]').click();
      await page.waitForFunction(() => document.getElementById('s-database')!.getBoundingClientRect().top < 120);
      await page.close();
    });

    it('every button and every link has an accessible name', async () => {
      const { page } = await open(demo, '#/overview');
      const unnamed: string[] = [];
      for (const tab of ['overview', 'guide', 'architecture', 'database', 'api', 'security', 'files']) {
        await page.evaluate((t) => (location.hash = `#/${t}`), tab);
        await page.waitForTimeout(150);
        // ponytail: approximate accessible name (text, aria-label, title, alt); axe-core if a11y rules multiply.
        const found = await page.$$eval('button, a[href]', (els) =>
          els.filter((e) => !(e.textContent?.trim() || e.getAttribute('aria-label') || e.getAttribute('title') || e.querySelector('img[alt]'))).map((e) => e.outerHTML.slice(0, 80)),
        );
        unnamed.push(...found.map((h) => `${tab}: ${h}`));
      }
      expect(unnamed).toEqual([]);
      await page.close();
    });
  });
});
