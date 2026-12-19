import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UiRoute } from '../../../../src/types/index.js';
import { isColor, routeTree, treeRowKey } from './model';

const route = (r: string, app?: string): UiRoute => ({ route: r, app, file: `${app ?? 'src'}/page.tsx`, status: 'modified', via: [] });

describe('isColor', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('without CSS.supports: rejects a value adding an image after a functional color', () => {
    expect(isColor('rgb(0 0 0) url(https://beacon.example.test/opened.png)')).toBe(false);
    expect(isColor('rgb(0 0 0) url(x.png)')).toBe(false);
    expect(isColor('hsl(0 0% 0%) hsl(1 2% 3%)')).toBe(false);
    expect(isColor('rgb(url(x.png))')).toBe(false);
    expect([isColor('rgb(0 0 0)'), isColor('#123'), isColor('color-mix(in srgb, #fff 40%, rgb(0 0 0))')]).toEqual([true, true, true]);
  });

  it('with CSS.supports: the browser is authoritative, even for a color-formatted value', () => {
    const supports = vi.fn((_prop: string, v: string) => v === 'rebeccapurple');
    vi.stubGlobal('CSS', { supports });
    expect(isColor('rebeccapurple')).toBe(true);
    expect(isColor('rgb(0 0 0)')).toBe(false); // rejected by the browser (simulated), hence no swatch
    expect(supports).toHaveBeenCalledWith('color', 'rgb(0 0 0)');
    expect(isColor('var(--x)')).toBe(false); // var() passes CSS.supports in a real browser
    expect(supports).not.toHaveBeenCalledWith('color', 'var(--x)');
  });

  it('with CSS.supports: rejects substitutions the browser accepts without validating (fallback with url())', () => {
    // Chromium answers true for any value containing env(), attr(), if()…: their fallback may load an image.
    vi.stubGlobal('CSS', { supports: () => true });
    for (const v of [
      'env(foo, rgb(0 0 0) url(https://beacon.example.test/env.png))',
      'if(media(width > 1px): url(https://beacon.example.test/if.png); else: red)',
      'attr(data-c type(<color>), red)',
      '--brand-fn(red)',
      '--é(red)',
      'rgb(from env(foo) r g b)',
      'image-set(url(x.png) 1x)',
      // CSS escapes: `\65 \6e \76 (` is `env(` and `\75 \72 \6c (` is `url(` for the browser.
      '\\65 \\6e \\76 (foo, red \\75 \\72 \\6c (https://beacon.example.test/esc.png))',
      '\\76 ar(--x, red)',
    ]) {
      expect(isColor(v), v).toBe(false);
    }
    expect(['rebeccapurple', 'rgb(calc(255 / 2) 0 0)', 'color-mix(in oklch, red 40%, blue)', 'light-dark(#fff, #000)'].map(isColor)).toEqual([true, true, true, true]);
  });
});

describe('routeTree', () => {
  it('monorepo: the same URL in two applications gives two rows, a distinct key per (app, route)', () => {
    const rows = routeTree([route('/', 'apps/shop'), route('/users', 'apps/admin'), route('/', 'apps/admin')]);
    expect(rows.map((r) => [r.app, r.path, r.depth, r.route?.app])).toEqual([
      ['apps/admin', '/', 0, 'apps/admin'],
      ['apps/admin', '/users', 1, 'apps/admin'],
      ['apps/shop', '/', 0, 'apps/shop'],
    ]);
    expect(new Set(rows.map(treeRowKey)).size).toBe(rows.length);
  });

  it('outside a monorepo: a single tree, without application', () => {
    const rows = routeTree([route('/b'), route('/a')]);
    expect(rows.map((r) => [r.app, r.path])).toEqual([
      [undefined, '/a'],
      [undefined, '/b'],
    ]);
  });
});
