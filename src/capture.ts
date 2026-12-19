import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cmp } from './analyzers/util.js';
import type { UiCaptureConfig } from './map/project.js';
import { tr } from './i18n.js';

export interface CaptureOptions {
  /** URL of the running application, e.g. http://localhost:3000 */
  baseUrl: string;
  /** Routes to capture (dynamic segments already substituted). */
  routes: string[];
  outDir: string;
  config: UiCaptureConfig;
}

export interface CaptureManifestEntry {
  route: string;
  viewport: string;
  file: string; // relative to outDir
  width: number;
  height: number;
  error?: string;
}

export interface CaptureManifest {
  baseUrl: string;
  entries: CaptureManifestEntry[];
}

export const MANIFEST_FILE = 'manifest.json';
/** Maximum height of a full-page screenshot (px). */
const MAX_HEIGHT = 10_000;

/** Stable file name for a route: `/products/1` → `products-1`, `/` → `index`. */
export function routeSlug(route: string): string {
  return (
    route
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '') || 'index'
  );
}

/** Stylesheet injected before capture: frozen rendering (finished animations, no transition nor blinking caret). */
export function freezeCss(mask: string[]): string {
  const rules = [
    '*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; animation-iteration-count: 1 !important;' +
      ' transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }',
  ];
  // One rule per selector: an invalid selector does not cancel the others.
  for (const sel of mask) if (sel.trim()) rules.push(`${sel} { visibility: hidden !important; }`);
  return rules.join('\n');
}

const firstLine = (err: unknown) => String((err as Error)?.message ?? err).split('\n')[0].trim();

type Playwright = typeof import('playwright');

async function loadPlaywright(): Promise<Playwright> {
  try {
    return await import('playwright');
  } catch {
    throw new Error(tr('Playwright est requis pour les captures : npm install -D playwright (puis npx playwright install chromium, ou Google Chrome installé).', 'Playwright is required for screenshots: npm install -D playwright (then npx playwright install chromium, or an installed Google Chrome).'));
  }
}

async function launch(pw: Playwright) {
  try {
    return await pw.chromium.launch();
  } catch (first) {
    // Playwright browser not downloaded: fall back to Google Chrome installed on the machine.
    try {
      return await pw.chromium.launch({ channel: 'chrome' });
    } catch {
      throw new Error(tr(`Aucun navigateur disponible (${firstLine(first)}). Lancez « npx playwright install chromium » ou installez Google Chrome.`, `No browser available (${firstLine(first)}). Run “npx playwright install chromium” or install Google Chrome.`));
    }
  }
}

/** Width and height read from the IHDR header of a PNG. */
function pngSize(buf: Buffer): { width: number; height: number } {
  return buf.length >= 24 ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) } : { width: 0, height: 0 };
}

function joinUrl(baseUrl: string, route: string): string {
  return baseUrl.replace(/\/+$/, '') + (route.startsWith('/') ? route : `/${route}`);
}

/**
  * Captures each route for each viewport (Playwright, Chromium) and writes `outDir/manifest.json`.
  * An error on a route (HTTP ≥ 400, timeout…) is recorded in its entry without interrupting the others.
 */
export async function capture(opts: CaptureOptions): Promise<CaptureManifest> {
  const { baseUrl, outDir, config } = opts;
  const routes = [...new Set(opts.routes.map((r) => r.trim()).filter(Boolean))];
  const pw = await loadPlaywright();
  mkdirSync(outDir, { recursive: true });
  const browser = await launch(pw);
  const entries: CaptureManifestEntry[] = [];
  const used = new Set<string>();
  const css = freezeCss(config.mask ?? []);
  try {
    for (const vp of config.viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
        colorScheme: 'light',
        locale: 'fr-FR',
        timezoneId: 'UTC',
      });
      try {
        const page = await context.newPage();
        for (const route of routes) {
          let file = `${routeSlug(route)}@${routeSlug(vp.name)}.png`;
          for (let n = 2; used.has(file); n++) file = `${routeSlug(route)}-${n}@${routeSlug(vp.name)}.png`;
          used.add(file);
          const entry: CaptureManifestEntry = { route, viewport: vp.name, file, width: 0, height: 0 };
          try {
            const res = await page.goto(joinUrl(baseUrl, route), { waitUntil: config.waitUntil, timeout: 30_000 });
            if (res && res.status() >= 400) throw new Error(`HTTP ${res.status()}`);
            await page.addStyleTag({ content: css });
            // Expression evaluated in the page (Node typings do not include the DOM).
            await page.evaluate('document.fonts ? document.fonts.ready.then(() => true) : true');
            if (config.delay > 0) await page.waitForTimeout(config.delay);
            // Capped full page: an infinite page would produce an image pixelmatch could not compare in memory.
            const fullHeight = config.fullPage ? Number(await page.evaluate('document.documentElement.scrollHeight')) || vp.height : vp.height;
            const clip = fullHeight > MAX_HEIGHT ? { x: 0, y: 0, width: vp.width, height: MAX_HEIGHT } : undefined;
            const buf = await page.screenshot({ fullPage: config.fullPage, clip, animations: 'disabled', caret: 'hide' });
            writeFileSync(path.join(outDir, file), buf);
            Object.assign(entry, pngSize(buf));
          } catch (err) {
            entry.error = firstLine(err);
          }
          entries.push(entry);
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  entries.sort((a, b) => cmp(a.route, b.route) || cmp(a.viewport, b.viewport));
  const manifest: CaptureManifest = { baseUrl, entries };
  writeFileSync(path.join(outDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
