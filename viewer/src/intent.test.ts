import { describe, expect, it } from 'vitest';
import type { FileChange } from '../../src/types/index.js';
import { checkIntent } from './intent';

const file = (path: string, added: string[] = [], extra: Partial<FileChange> = {}): FileChange => ({
  path, status: 'modified', kind: 'source', additions: added.length, deletions: 0, binary: false, whitespaceOnly: false, module: 'm',
  hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: added.length, header: '', lines: added.map((text) => ({ type: 'add' as const, text })) }],
  ...extra,
});

describe('description confrontée au diff', () => {
  const files = [
    file('src/analyzers/cloud.ts', ['export function parseTerraform() {}']),
    file('src/render/markdown.ts', ['const x = 1;']),
    file('README.md', [], { kind: 'docs' }),
  ];

  it('retrouve les fichiers et symboles cités, signale ceux absents du diff', () => {
    const { claims } = checkIntent('Ajoute `src/analyzers/cloud.ts` et `parseTerraform` ; corrige `oubli.ts` et `ghostFn`. Lancez `npm run bench`.', files);
    expect(claims).toEqual([
      { text: 'src/analyzers/cloud.ts', file: 'src/analyzers/cloud.ts', found: true },
      { text: 'parseTerraform', found: true },
      { text: 'oubli.ts', found: false },
      { text: 'ghostFn', found: false },
    ]);
  });

  it('liste le code modifié que la description ne cite pas (ni par chemin, ni par nom)', () => {
    expect(checkIntent('Nouvel analyseur `cloud.ts`.', files).unmentioned.map((f) => f.path)).toEqual(['src/render/markdown.ts']);
    expect(checkIntent('Le rendu markdown change aussi.', files).unmentioned.map((f) => f.path)).toEqual(['src/analyzers/cloud.ts']);
    expect(checkIntent(undefined, files).unmentioned).toHaveLength(2);
  });
});
