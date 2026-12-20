import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests run against the real service and the real web build:
 *
 *  - the relay is started with the project's own CLI (same entry point a
 *    deployment uses), on a throwaway SQLite file;
 *  - Vite serves the app on a second port, so the browser genuinely crosses
 *    origins and CORS is exercised rather than bypassed;
 *  - the authenticator is Chromium's virtual one, driven over CDP. It produces
 *    real WebAuthn attestations and assertions that `@simplewebauthn/server`
 *    verifies for real — see docs/TESTING.md for what that does and does not
 *    prove.
 */
const WEB_PORT = 5174;
const SERVICE_PORT = 8799;

/**
 * A fresh relay database per run, never overwritten in place.
 *
 * Deleting the previous file would be tidier, but this environment sends
 * deletions to the OS trash, which fails headless. A unique name achieves the
 * same isolation (no run inherits another run's account) and leaves the old
 * files inside a gitignored directory.
 */
const STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const DATABASE = `.playwright/sync-${STAMP}.sqlite`;

export default defineConfig({
  outputDir: process.env.STREAM_TEST_OUTPUT ?? `build/browser-${STAMP}`,
  testDir: './tests/browser',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './tests/browser/global-setup.ts',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node --import tsx apps/sync-server/src/cli.ts',
      url: `http://127.0.0.1:${SERVICE_PORT}/v1/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        STREAM_SYNC_PORT: String(SERVICE_PORT),
        STREAM_SYNC_DATABASE: DATABASE,
        STREAM_HOST: '127.0.0.1',
        STREAM_RP_ID: 'localhost',
        STREAM_ORIGIN: `http://localhost:${WEB_PORT}`,
        STREAM_RP_NAME: 'Stream (test)',
      },
    },
    {
      command: `npx vite apps/web --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
