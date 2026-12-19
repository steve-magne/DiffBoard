import { describe, expect, it } from 'vitest';
import type { FileChange } from '../../src/types/index.js';
import { checkIntent } from './intent';

const file = (path: string, added: string[] = [], extra: Partial<FileChange> = {}): FileChange => ({
  path, status: 'modified', kind: 'source', additions: added.length, deletions: 0, binary: false, whitespaceOnly: false, module: 'm',
  hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: added.length, header: '', lines: added.map((text) => ({ type: 'add' as const, text })) }],
  ...extra,
});

describe('description checked against the diff', () => {
  const files = [
    file('src/analyzers/cloud.ts', ['export function parseTerraform() {}']),
    file('src/render/markdown.ts', ['const x = 1;']),
    file('README.md', [], { kind: 'docs' }),
  ];

  it('finds the quoted files and symbols, flags those absent from the diff', () => {
    const { claims } = checkIntent('Adds `src/analyzers/cloud.ts` and `parseTerraform`; fixes `missing.ts` and `ghostFn`. Run `npm run bench`.', files);
    expect(claims).toEqual([
      { text: 'src/analyzers/cloud.ts', file: 'src/analyzers/cloud.ts', found: true },
      { text: 'parseTerraform', found: true },
      { text: 'missing.ts', found: false },
      { text: 'ghostFn', found: false },
    ]);
  });

  it('lists the changed code that the description does not quote (neither by path nor by name)', () => {
    expect(checkIntent('New analyzer `cloud.ts`.', files).unmentioned.map((f) => f.path)).toEqual(['src/render/markdown.ts']);
    expect(checkIntent('The markdown rendering changes too.', files).unmentioned.map((f) => f.path)).toEqual(['src/analyzers/cloud.ts']);
    expect(checkIntent(undefined, files).unmentioned).toHaveLength(2);
  });
});
