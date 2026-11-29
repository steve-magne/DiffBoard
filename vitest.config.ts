import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/**/*.test.ts', 'viewer/src/**/*.test.ts'], testTimeout: 30000, pool: 'forks' },
});
