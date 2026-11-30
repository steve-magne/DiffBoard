import { describe, expect, it } from 'vitest';
import type { FileChange, Finding } from '../../../../src/types/index.js';
import { findingsByFile, moduleNamer } from '../files/model';
import { fitLabel, moduleTiles, squarify, type Rect } from './layout';

const area = (r: Rect) => r.w * r.h;
const overlaps = (a: Rect, b: Rect) => a.x + 1e-6 < b.x + b.w && b.x + 1e-6 < a.x + a.w && a.y + 1e-6 < b.y + b.h && b.y + 1e-6 < a.y + a.h;

function file(path: string, module: string, additions: number, deletions: number, extra: Partial<FileChange> = {}): FileChange {
  return { path, module, additions, deletions, status: 'modified', kind: 'source', binary: false, whitespaceOnly: false, hunks: [], ...extra };
}

describe('squarify', () => {
  const box = { x: 0, y: 0, w: 600, h: 300 };
  const items = [6, 6, 4, 3, 2, 2, 1].map((value, i) => ({ id: `m${i}`, value }));

  it('pave exactement la zone, sans chevauchement, aires proportionnelles', () => {
    const placed = squarify(items, box);
    expect(placed).toHaveLength(items.length);
    const total = items.reduce((n, it) => n + it.value, 0);
    expect(placed.reduce((n, p) => n + area(p), 0)).toBeCloseTo(area(box), 6);
    for (const p of placed) {
      expect(area(p)).toBeCloseTo((p.item.value / total) * area(box), 6);
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.y).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x + p.w).toBeLessThanOrEqual(box.w + 1e-6);
      expect(p.y + p.h).toBeLessThanOrEqual(box.h + 1e-6);
    }
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(overlaps(placed[i], placed[j])).toBe(false);
  });

  it('produit des tuiles proches du carré (exemple de référence de l’article, zone 6 × 4)', () => {
    const placed = squarify(items, { x: 0, y: 0, w: 600, h: 400 });
    const worst = Math.max(...placed.map((p) => Math.max(p.w / p.h, p.h / p.w)));
    expect(worst).toBeLessThan(3);
  });

  it('est déterministe et départage les égalités par l’ordre d’entrée', () => {
    const a = squarify(items, box);
    const b = squarify([...items], box);
    expect(a).toEqual(b);
    expect(a.map((p) => p.item.id).slice(0, 2)).toEqual(['m0', 'm1']);
  });

  it('ignore les valeurs nulles, négatives ou invalides et les zones vides', () => {
    expect(squarify([{ value: 0 }, { value: -3 }, { value: Number.NaN }], box)).toEqual([]);
    expect(squarify([{ value: 1 }], { x: 0, y: 0, w: 0, h: 100 })).toEqual([]);
    expect(squarify([], box)).toEqual([]);
    const single = squarify([{ value: 0 }, { value: 5 }], box);
    expect(single).toHaveLength(1);
    expect(single[0]).toMatchObject({ x: 0, y: 0, w: 600, h: 300 });
  });
});

describe('moduleTiles', () => {
  const files = [
    file('services/payments.ts', 'payments', 10, 2),
    file('services/orders.ts', 'orders', 5, 5),
    file('services/discounts.ts', 'orders', 20, 0, { status: 'added' }),
    file('package-lock.json', 'infra', 190, 190, { kind: 'lockfile', skippable: 'Lockfile régénéré' }),
    file('package.json', 'infra', 2, 2, { kind: 'config' }),
    file('generated/client.ts', 'shared', 3, 2, { kind: 'generated', skippable: 'Fichier généré' }),
    file('components/New.tsx', 'components', 15, 0, { status: 'added' }),
    file('components/Old.tsx', '~legacy', 0, 30, { status: 'deleted' }),
  ];
  const findings: Finding[] = [
    { id: 'security.secret:x', spectrum: 'security', severity: 'critical', title: 'Secret', file: 'services/payments.ts', line: 3 },
    { id: 'tests.untested:y', spectrum: 'tests', severity: 'warning', title: 'Non testé', file: 'services/discounts.ts' },
    { id: 'dependencies.lock:z', spectrum: 'dependencies', severity: 'info', title: 'Lockfile', file: 'package-lock.json' },
  ];
  const name = moduleNamer([{ id: 'payments', name: 'Paiements' }]);

  it('mode « à relire » : exclut les fichiers à survoler et les modules sans ligne à relire', () => {
    const tiles = moduleTiles(files, findingsByFile(findings), name, 'review');
    expect(tiles.map((t) => [t.id, t.lines, t.files, t.tone])).toEqual([
      ['~legacy', 30, 1, 'deleted'],
      ['orders', 30, 2, 'warning'],
      ['components', 15, 1, 'added'],
      ['payments', 12, 1, 'critical'],
      ['infra', 4, 1, 'modified'],
    ]);
    expect(tiles.find((t) => t.id === 'payments')?.label).toBe('Paiements');
    expect(tiles.find((t) => t.id === '~legacy')?.label).toBe('legacy/');
  });

  it('mode « tout le diff » : inclut lockfiles et générés, teinte « à survoler » si le module n’a que cela', () => {
    const tiles = moduleTiles(files, findingsByFile(findings), name, 'all');
    expect(tiles[0]).toMatchObject({ id: 'infra', lines: 384, files: 2, tone: 'modified', findings: 1 });
    expect(tiles.find((t) => t.id === 'shared')).toMatchObject({ tone: 'skim', lines: 5 });
  });

  it('garde visibles les renommages purs (valeur minimale 1) en mode « tout le diff »', () => {
    const tiles = moduleTiles([file('a/b.ts', 'a', 0, 0, { status: 'renamed', skippable: 'Renommage' })], new Map(), name, 'all');
    expect(tiles).toEqual([{ id: 'a', label: 'a', value: 1, lines: 0, files: 1, tone: 'skim', findings: 0 }]);
    expect(moduleTiles([file('a/b.ts', 'a', 0, 0, { skippable: 'Renommage' })], new Map(), name, 'review')).toEqual([]);
  });
});

describe('fitLabel', () => {
  it('tronque avec une ellipse ou renonce si la place manque', () => {
    expect(fitLabel('Paiements', 200)).toBe('Paiements');
    expect(fitLabel('Paiements fractionnés', 70)).toBe('Paiements…');
    expect(fitLabel('Paiements', 14)).toBe('');
  });
});
