import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@stream/core': resolve('./packages/core/src/index.ts'),
      '@stream/sync': resolve('./packages/sync/src/index.ts'),
      '@stream/db': resolve('./packages/db/src/index.ts'),
      '@stream/feeds': resolve('./packages/feeds/src/index.ts'),
      '@stream/connectors': resolve('./packages/connectors/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
    environment: 'node',
    reporters: ['default'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
    },
  },
});
