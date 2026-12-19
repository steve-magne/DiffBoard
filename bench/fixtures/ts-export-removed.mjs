// Removed export still imported (breaks), incompatible signature, compatible signature (silent).
const lines = (...l) => l.join('\n') + '\n';

export const base = {
  'src/pay.ts': lines('export function charge(amount: number) {}', 'export function refund(id: string) {}', 'export function quote(a: number) {}'),
  'src/checkout.ts': lines("import { charge, refund } from './pay';", 'charge(1); refund("x");'),
  'src/cart.ts': lines("import { quote } from './pay';", 'quote(1);'),
};
export const head = {
  'src/pay.ts': lines('export function charge(amount: number, currency: string) {}', 'export function quote(a: number, b = 0) {}'),
  'src/checkout.ts': lines("import { charge, refund } from './pay';", 'charge(1, "eur"); refund("x");'),
};

export const expected = {
  tags: { persona: ['tech-lead'], tech: ['typescript'] },
  must: ['critical:api.export-removed:src/pay.ts', 'warning:api.signature:src/pay.ts'],
  mustNot: [],
  maxFindings: 5,
  level: 'low', // calibration: 1 critical + 1 warning (15 pts) stay below the medium threshold
};
