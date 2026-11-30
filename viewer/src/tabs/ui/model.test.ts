import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UiRoute } from '../../../../src/types/index.js';
import { isColor, routeTree, treeRowKey } from './model';

const route = (r: string, app?: string): UiRoute => ({ route: r, app, file: `${app ?? 'src'}/page.tsx`, status: 'modified', via: [] });

describe('isColor', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sans CSS.supports : refuse une valeur qui ajoute une image après une couleur fonctionnelle', () => {
    expect(isColor('rgb(0 0 0) url(https://beacon.example.test/opened.png)')).toBe(false);
    expect(isColor('rgb(0 0 0) url(x.png)')).toBe(false);
    expect(isColor('hsl(0 0% 0%) hsl(1 2% 3%)')).toBe(false);
    expect(isColor('rgb(url(x.png))')).toBe(false);
    expect([isColor('rgb(0 0 0)'), isColor('#123'), isColor('color-mix(in srgb, #fff 40%, rgb(0 0 0))')]).toEqual([true, true, true]);
  });

  it('avec CSS.supports : le navigateur fait foi, même pour une valeur au format de couleur', () => {
    const supports = vi.fn((_prop: string, v: string) => v === 'rebeccapurple');
    vi.stubGlobal('CSS', { supports });
    expect(isColor('rebeccapurple')).toBe(true);
    expect(isColor('rgb(0 0 0)')).toBe(false); // refusée par le navigateur (simulé), donc pas de pastille
    expect(supports).toHaveBeenCalledWith('color', 'rgb(0 0 0)');
    expect(isColor('var(--x)')).toBe(false); // var() passe CSS.supports dans un vrai navigateur
    expect(supports).not.toHaveBeenCalledWith('color', 'var(--x)');
  });

  it('avec CSS.supports : refuse les substitutions que le navigateur accepte sans les valider (repli avec url())', () => {
    // Chromium répond true pour toute valeur contenant env(), attr(), if()… : leur repli peut charger une image.
    vi.stubGlobal('CSS', { supports: () => true });
    for (const v of [
      'env(foo, rgb(0 0 0) url(https://beacon.example.test/env.png))',
      'if(media(width > 1px): url(https://beacon.example.test/if.png); else: red)',
      'attr(data-c type(<color>), red)',
      '--brand-fn(red)',
      '--é(red)',
      'rgb(from env(foo) r g b)',
      'image-set(url(x.png) 1x)',
      // Échappements CSS : `\65 \6e \76 (` est `env(` et `\75 \72 \6c (` est `url(` pour le navigateur.
      '\\65 \\6e \\76 (foo, red \\75 \\72 \\6c (https://beacon.example.test/esc.png))',
      '\\76 ar(--x, red)',
    ]) {
      expect(isColor(v), v).toBe(false);
    }
    expect(['rebeccapurple', 'rgb(calc(255 / 2) 0 0)', 'color-mix(in oklch, red 40%, blue)', 'light-dark(#fff, #000)'].map(isColor)).toEqual([true, true, true, true]);
  });
});

describe('routeTree', () => {
  it('monorepo : la même URL dans deux applications donne deux lignes, une clé distincte par (app, route)', () => {
    const rows = routeTree([route('/', 'apps/shop'), route('/users', 'apps/admin'), route('/', 'apps/admin')]);
    expect(rows.map((r) => [r.app, r.path, r.depth, r.route?.app])).toEqual([
      ['apps/admin', '/', 0, 'apps/admin'],
      ['apps/admin', '/users', 1, 'apps/admin'],
      ['apps/shop', '/', 0, 'apps/shop'],
    ]);
    expect(new Set(rows.map(treeRowKey)).size).toBe(rows.length);
  });

  it('hors monorepo : un seul arbre, sans application', () => {
    const rows = routeTree([route('/b'), route('/a')]);
    expect(rows.map((r) => [r.app, r.path])).toEqual([
      [undefined, '/a'],
      [undefined, '/b'],
    ]);
  });
});
