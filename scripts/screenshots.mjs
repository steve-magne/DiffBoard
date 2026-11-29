#!/usr/bin/env node
// Captures du rapport de démonstration pour le README (docs/assets/*.png).
//   npm run demo && node scripts/screenshots.mjs
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = path.join(ROOT, '.diffboard-out/demo-report');
const OUT = path.join(ROOT, 'docs/assets');
if (!existsSync(path.join(REPORT, 'index.html'))) throw new Error('Lancez d’abord « npm run demo ».');
mkdirSync(OUT, { recursive: true });

const server = http.createServer((req, res) => {
  const p = path.join(REPORT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!p.startsWith(REPORT) || !existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': p.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8' }).end(readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const { chromium } = await import('playwright');
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const shots = [
  ['overview', '#/overview', 'light'],
  ['architecture', '#/architecture', 'light'],
  ['ui', '#/ui', 'light'],
  ['database', '#/database', 'light'],
  ['guide', '#/guide', 'light'],
  ['files', '#/files?f=services%2Fpayments.ts&l=3', 'dark'],
];
try {
  for (const [name, hash, theme] of shots) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: theme });
    await page.addInitScript((t) => localStorage.setItem('diffboard:theme', t), theme);
    await page.goto(base + hash, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    await page.close();
    console.log(`✔ docs/assets/${name}.png`);
  }
} finally {
  await browser.close();
  server.close();
}
