/// <reference types="node" />
// Non-régression du viewer dans un vrai navigateur : défilement vers une ligne, comparateur, pastilles de couleur,
// états vides avec constats, liens vers l'onglet Fichiers. Le viewer est compilé hors de dist/ ; ignoré sans Chromium.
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

/** Chromium de Playwright, sinon Google Chrome installé (comme `diffboard capture`) ; aucun navigateur : tests ignorés. */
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

/** Fichier de 200 lignes : la PR supprime les lignes 40 à 100 (1er hunk) puis ajoute `eval(x)` en nouvelle ligne 50 (2e hunk). */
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

describe.skipIf(!launched)('viewer dans Chromium', () => {
  const browser = launched!;
  let outDir = '';
  let template = '';

  beforeAll(async () => {
    outDir = mkdtempSync(path.join(tmpdir(), 'diffboard-viewer-'));
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production'; // vitest impose « test » : on compile comme `vite build`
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

  /** Ouvre le rapport sur `hash` ; toute requête hors du rapport est bloquée et notée dans `external`. */
  async function open(report: Report, hash: string, assets: Record<string, Buffer> = {}): Promise<{ page: Page; external: string[] }> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const external: string[] = [];
    const html = template
      .replace('__DIFFBOARD_DATA__', () => JSON.stringify(report).replace(/</g, '\\u003c'))
      .replace(/<html lang="[a-z]+">/, `<html lang="${report.lang ?? 'fr'}">`); // comme render/html.ts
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

  /** La ligne marquée (`tr.mark`) finit dans la fenêtre. */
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
    const finding: Finding = { id: 'security.eval:src/app.ts', spectrum: 'security', severity: 'warning', title: 'eval() ajouté', file: 'src/app.ts', line: 50 };
    report.files = [longDiff()];
    report.security.findings = [finding];
    return report;
  };

  it('rapport en anglais : aucun libellé du viewer ne reste en français, états vides compris', async () => {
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

  it('planche Architecture cloud : affichée seulement avec des changements Terraform, sans libellé français en anglais', async () => {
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
    expect(text.toUpperCase()).toContain('BEDROCK AGENTCORE'); // titres de carte en capitales (CSS)
    expect(text.split('\n').filter((l) => /\b(ressources?|détruite|modifiée|données|racine|impactée|toutes)\b/i.test(l))).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await page.close();
  });

  it('viewer#2 : un lien vers une ligne venu d’un autre onglet fait défiler le diff jusqu’à elle', async () => {
    const { page } = await open(lineReport(), '#/security');
    await page.locator('a[href="#/files?f=src%2Fapp.ts&l=50"]').first().click();
    await page.waitForSelector('tr.mark');
    await markInView(page);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await page.close();
  });

  it('viewer#2 : ouvrir directement #/files?f=…&l=N amène la ligne à l’écran', async () => {
    const { page } = await open(lineReport(), '#/files?f=src%2Fapp.ts&l=50');
    await page.waitForSelector('tr.mark');
    await markInView(page);
    await page.close();
  });

  it('viewer#3 : le défilement vise la nouvelle ligne N, pas une ligne supprimée de même numéro plus haut', async () => {
    const { page } = await open(lineReport(), '#/files?f=src%2Fapp.ts');
    await page.waitForSelector('.diff tr.del');
    await page.evaluate(() => (location.hash = '#/files?f=src%2Fapp.ts&l=50'));
    await page.waitForSelector('tr.mark');
    await markInView(page);
    await page.close();
  });

  it('viewer#5 : la largeur forcée d’une capture n’est pas reportée sur la suivante', async () => {
    const report = baseReport();
    const shot = (id: string): Screenshot => ({
      id, route: `/${id}`, viewport: 'desktop', width: 1000, height: 600, base: `shots/${id}.base.png`, head: `shots/${id}.head.png`, mismatch: 0.1, regions: [], status: 'changed',
    });
    report.ui.screenshots = [shot('a'), shot('b')];
    // A : base plus étroite que le head (débordement horizontal ajouté par la PR) ; B : même largeur.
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

  it('viewer#0 : une variable CSS « couleur + url() » n’affiche pas de pastille et ne charge rien', async () => {
    const report = baseReport();
    report.ui.styles = [
      {
        file: 'src/theme.css', status: 'modified', selectors: [':root'],
        tokens: [
          { name: '--brand', scope: ':root', before: '#112233', after: 'rgb(0 0 0) url(https://beacon.example.test/opened.png)' },
          // Substitutions : CSS.supports('color', …) répond true, le repli porte l'image.
          { name: '--env', scope: ':root', after: 'env(foo, rgb(0 0 0) url(https://beacon.example.test/env.png))' },
          { name: '--if', scope: ':root', after: 'if(media(width > 1px): url(https://beacon.example.test/if.png); else: red)' },
          // Même chose, noms échappés : `env(foo, red url(…))`.
          { name: '--esc', scope: ':root', after: '\\65 \\6e \\76 (foo, red \\75 \\72 \\6c (https://beacon.example.test/esc.png))' },
        ],
      },
    ];
    const { page, external } = await open(report, '#/ui');
    await page.waitForSelector('.ui-tokens');
    await page.waitForTimeout(300); // laisse partir une éventuelle requête d'image de fond
    expect(await page.locator('.ui-swatch').count()).toBe(1); // seulement #112233
    expect(external).toEqual([]);
    // Le filtre isColor suffit seul : même avec l'ancienne règle `background: var(--sw)`, rien n'est chargé.
    await page.addStyleTag({ content: '.ui-swatch { background: var(--sw) !important; }' });
    await page.waitForTimeout(300);
    expect(external).toEqual([]);
    await page.close();
  });

  it('viewer#4 : les constats d’un spectre vide (erreur d’analyseur, captures ignorées) restent visibles', async () => {
    const report = baseReport();
    const err = (s: Spectrum): Finding => ({ id: `${s}.analyzer-error`, spectrum: s, severity: 'warning', title: `Analyse « ${s} » impossible` });
    report.architecture.findings = [err('architecture')];
    report.database.findings = [err('database')];
    report.ui.findings = [{ id: 'ui.shots-manifest:base', spectrum: 'ui', severity: 'info', title: 'Captures de la base ignorées' }];
    const { page } = await open(report, '#/ui');
    for (const [hash, title] of [
      ['#/ui', 'Captures de la base ignorées'],
      ['#/database', 'Analyse « database » impossible'],
      ['#/architecture', 'Analyse « architecture » impossible'],
    ]) {
      await page.evaluate((h) => (location.hash = h), hash);
      await page.waitForSelector('.empty');
      // Page unique : les constats attendus sont ceux de la section visée par l'URL.
      expect(await page.locator(`#s-${hash.slice(2)} .findings`).allInnerTexts(), hash).toEqual([expect.stringContaining(title)]);
    }
    await page.close();
  });

  it('viewer#6 et UiRoute.app : pas de lien vers un fichier hors PR ; même URL dans deux applications', async () => {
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

  // ── Budgets UX : juges déterministes de l'ergonomie, sur le rapport de démonstration (voir docs/architecture.md). ──
  describe('budgets UX', () => {
    let demo: Report;
    beforeAll(async () => {
      const fixture = await import(path.join(ROOT, 'scripts/demo-fixture.mjs'));
      demo = (await makeReport(fixture.base, fixture.head)).report;
    });

    it('le viewer autonome reste sous 900 Ko', () => {
      expect(Buffer.byteLength(template)).toBeLessThan(900 * 1024);
    });

    // Ancien écart connu, tenu depuis le cartouche de la vue d'ensemble : le tableau des révisions est dans le premier écran.
    it('le premier constat critique est visible sans défiler (1280×800)', async () => {
      const { page } = await open(demo, '#/overview');
      const box = (await page.locator('.ov-attention .finding').first().boundingBox())!;
      await page.close();
      expect(box.y + box.height).toBeLessThanOrEqual(800);
    });

    it('le premier point d’attention est critique et mène à son fichier (et sa ligne) en un clic', async () => {
      const { page } = await open(demo, '#/overview');
      const first = page.locator('.ov-attention .finding').first();
      const title = await first.locator('.ttl').innerText();
      const finding = SPECTRA.flatMap((s) => demo[s].findings).find((f) => f.severity === 'critical' && f.title === title);
      expect(finding, 'le premier point d’attention est critique').toBeDefined();
      await first.locator('a.filelink').first().click();
      await page.waitForFunction((f) => new URLSearchParams(location.hash.split('?')[1]).get('f') === f, finding!.file);
      if (finding!.line) await markInView(page);
      await page.close();
    });

    it('lentille DBA : les points d’attention commencent par la base de données, le guide par les migrations', async () => {
      const { page } = await open(demo, '#/overview');
      await page.selectOption('.lens-select', 'dba');
      expect(await page.locator('.ov-attention .finding .sf-spectrum').allInnerTexts()).toSatisfy((labels: string[]) =>
        labels.length > 0 && labels.every((l) => ['Base de données', 'API & contrats'].includes(l.trim())),
      );
      await page.evaluate(() => (location.hash = '#/guide'));
      const paths = await page.locator('.gd-item .gd-path').allInnerTexts();
      expect(paths.length).toBeGreaterThan(0);
      expect(paths.some((p) => /migrations|prisma/.test(p))).toBe(true);
      expect(paths.some((p) => /\.css$/.test(p))).toBe(false);
      await page.close();
    });

    it('aucun onglet ne déborde horizontalement à 390 px', async () => {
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

    it('page unique : la carte réunit écrans, architecture et données ; le menu amène à la section et la signale', async () => {
      const { page } = await open(demo, '#/overview');
      expect(await page.locator('#s-overview .ov-layer-head h3').allInnerTexts()).toEqual([
        demo.summary.spectra.ui.headline,
        demo.summary.spectra.architecture.headline,
        demo.summary.spectra.database.headline,
      ]);
      // Avant : la table créée par la PR n'existe pas encore.
      await page.locator('#s-overview .seg button').first().click();
      await page.waitForSelector('#s-overview .ov-table.base');
      await page.locator('.sidebar a[href="#/database"]').click();
      await page.waitForFunction(() => {
        const top = document.getElementById('s-database')!.getBoundingClientRect().top;
        return top >= 0 && top < 120;
      });
      await page.waitForSelector('.sidebar a[href="#/database"][aria-current="page"]');
      // Lien déjà courant après défilement : le menu ramène quand même à la section.
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('.sidebar a[href="#/database"]').click();
      await page.waitForFunction(() => document.getElementById('s-database')!.getBoundingClientRect().top < 120);
      await page.close();
    });

    it('chaque bouton et chaque lien a un nom accessible', async () => {
      const { page } = await open(demo, '#/overview');
      const unnamed: string[] = [];
      for (const tab of ['overview', 'guide', 'architecture', 'database', 'api', 'security', 'files']) {
        await page.evaluate((t) => (location.hash = `#/${t}`), tab);
        await page.waitForTimeout(150);
        // ponytail: nom accessible approché (texte, aria-label, title, alt) ; axe-core si les règles a11y se multiplient.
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
