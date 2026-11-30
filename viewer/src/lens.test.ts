import { describe, expect, it } from 'vitest';
import type { FileChange, Finding } from '../../src/types/index.js';
import { fileInLens, findingInLens, languagesOf } from './lens';

const file = (path: string, extra: Partial<FileChange> = {}): FileChange => ({
  path, status: 'modified', kind: 'source', additions: 1, deletions: 0, binary: false, whitespaceOnly: false, module: 'm', hunks: [], ...extra,
});
const files = [file('db/1.sql', { kind: 'migration', language: 'SQL' }), file('a.go', { language: 'Go' }), file('b.ts', { language: 'TypeScript' })];
const byPath = new Map(files.map((f) => [f.path, f]));
const sec: Finding = { id: 's', spectrum: 'security', severity: 'critical', title: 's', file: 'a.go' };
const db: Finding = { id: 'd', spectrum: 'database', severity: 'warning', title: 'd', file: 'db/1.sql' };

describe('lentilles de revue', () => {
  it('persona : garde les constats de ses spectres', () => {
    expect([sec, db].filter((f) => findingInLens('dba', f, byPath))).toEqual([db]);
    expect([sec, db].filter((f) => findingInLens('security', f, byPath))).toEqual([sec]);
    expect([sec, db].filter((f) => findingInLens('', f, byPath))).toEqual([sec, db]);
  });

  it('technologie : garde les constats des fichiers du langage', () => {
    expect([sec, db].filter((f) => findingInLens('lang:Go', f, byPath))).toEqual([sec]);
  });

  it('guide : un fichier compte par sa nature, ses constats ou son langage', () => {
    expect(fileInLens('dba', files[0], [], byPath)).toBe(true); // migration sans constat
    expect(fileInLens('dba', files[1], [sec], byPath)).toBe(false);
    expect(fileInLens('security', files[1], [sec], byPath)).toBe(true);
    expect(fileInLens('lang:TypeScript', files[2], [], byPath)).toBe(true);
  });

  it('liste les langages présents, triés et sans doublon', () => {
    expect(languagesOf([...files, file('c.go', { language: 'Go' }), file('README')])).toEqual(['Go', 'SQL', 'TypeScript']);
  });
});
