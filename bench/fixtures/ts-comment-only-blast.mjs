// Noise to avoid: a PR that only rewrites comments of a widely imported file (e.g. a translation of the doc
// comments) must not raise "High blast radius": nothing can break for the 30 dependents.
const lines = (...l) => l.join('\n') + '\n';
const users = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/use${i}.ts`, lines("import { total } from './core';", `export const v${i} = total(${i});`)]));

export const base = {
  'src/core.ts': lines('// Calcule le total.', 'export function total(n: number) { return n * 2; }'),
  ...users(30),
};
export const head = {
  'src/core.ts': lines('// Computes the total.', 'export function total(n: number) { return n * 2; }'),
};

export const expected = {
  tags: { persona: ['tech-lead'], tech: ['typescript'] },
  must: [],
  mustNot: ['architecture.blast:*'],
  maxFindings: 1,
  level: 'low',
};
