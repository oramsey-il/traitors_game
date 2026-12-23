import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/web/test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
