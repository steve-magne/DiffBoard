// Guard for ts-comment-only-blast: the same widely imported file with a real code change keeps the warning.
const lines = (...l) => l.join('\n') + '\n';
const users = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/use${i}.ts`, lines("import { total } from './core';", `export const v${i} = total(${i});`)]));

export const base = {
  'src/core.ts': lines('// Computes the total.', 'export function total(n: number) { return n * 2; }'),
  ...users(30),
};
export const head = {
  'src/core.ts': lines('// Computes the total.', 'export function total(n: number) { return n * 3; }'),
};

export const expected = {
  tags: { persona: ['tech-lead'], tech: ['typescript'] },
  must: ['warning:architecture.blast:src/core.ts'],
  mustNot: [],
  maxFindings: 3,
  level: 'low',
};
