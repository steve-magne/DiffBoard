// Noise to avoid: reformatting (quotes, line break, trailing comma) without signature change.
const lines = (...l) => l.join('\n') + '\n';

export const base = {
  'src/logo.tsx': lines("export default function Logo(props: React.ComponentProps<'svg'>) {}", "export function pick(a: string, b = 'x',) {}"),
  'src/nav.tsx': lines("import Logo, { pick } from './logo';", 'pick(Logo);'),
};
export const head = {
  'src/logo.tsx': lines('export default function Logo(props: React.ComponentProps<"svg">) {}', 'export function pick(', '  a : string,', '  b = "x",', ') {}'),
};

export const expected = {
  tags: { persona: ['tech-lead', 'frontend'], tech: ['typescript', 'react'] },
  must: [],
  mustNot: ['api.*', 'critical:*'],
  maxFindings: 1,
  level: 'low',
};
