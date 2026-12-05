import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Order matters: vite matches aliases by prefix, so subpath entries must
    // come before their package root.
    alias: [
      { find: '@stream/sync/e2ee', replacement: resolve('./packages/sync/src/e2ee.ts') },
      { find: '@stream/sync/blobs', replacement: resolve('./packages/sync/src/blobs.ts') },
      { find: '@stream/sync/service', replacement: resolve('./packages/sync/src/client.ts') },
      {
        find: '@stream/identity/node',
        replacement: resolve('./packages/identity/src/vault-node.ts'),
      },
      {
        find: '@stream/identity/browser',
        replacement: resolve('./packages/identity/src/browser.ts'),
      },
      {
        find: '@stream/db/driver/sqljs',
        replacement: resolve('./packages/db/src/driver/sqljs.ts'),
      },
      {
        find: '@stream/db/driver/node-sqlite',
        replacement: resolve('./packages/db/src/driver/node-sqlite.ts'),
      },
      { find: '@stream/db/backup', replacement: resolve('./packages/db/src/backup-node.ts') },
      { find: '@stream/core', replacement: resolve('./packages/core/src/index.ts') },
      { find: '@stream/crypto', replacement: resolve('./packages/crypto/src/index.ts') },
      { find: '@stream/identity', replacement: resolve('./packages/identity/src/index.ts') },
      { find: '@stream/sync', replacement: resolve('./packages/sync/src/index.ts') },
      { find: '@stream/sync-server', replacement: resolve('./apps/sync-server/src/index.ts') },
      { find: '@stream/db', replacement: resolve('./packages/db/src/index.ts') },
      { find: '@stream/feeds', replacement: resolve('./packages/feeds/src/index.ts') },
      { find: '@stream/connectors', replacement: resolve('./packages/connectors/src/index.ts') },
    ],
  },
  test: {
    // `.test.mjs` is included for the plain-Node desktop scripts: they are not
    // part of the TypeScript project (they run under bare `node`), so a `.ts` test
    // could not import them without pulling `allowJs` into the compiler config for
    // the whole repo.
    include: [
      'packages/**/*.test.ts',
      'apps/**/*.test.ts',
      'apps/**/*.test.mjs',
      'tests/**/*.test.ts',
    ],
    environment: 'node',
    reporters: ['default'],
    // Integration suites start a real HTTP server and a real SQLite file, so the
    // default 5s per test is tight on a cold start.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
    },
  },
});
