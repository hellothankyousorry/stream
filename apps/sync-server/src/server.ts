/**
 * Boots the sync service.
 *
 * Deliberately a single process with a single SQLite file (no containers, no
 * message queue, no microservice split). The workload is "append opaque
 * ciphertext and serve what a device is missing", which a single node process
 * handles comfortably for a long time; splitting it would add failure modes
 * without solving anything (AGENTS.md §7).
 */
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createApp, type SyncApp } from './app.js';
import { createAuthService, type AuthService, type PasskeyConfig } from './auth.js';
import { ServiceDb, type ServiceDbOptions } from './db.js';

export interface SyncServerOptions {
  /** 0 picks a free port — used by the integration tests. */
  port?: number;
  hostname?: string;
  /** `:memory:` for tests, a file path in production. */
  database?: string;
  now?: () => number;
  passkey: PasskeyConfig;
  /** Defaults to the WebAuthn origin, which is the only browser that should talk to it. */
  allowedOrigins?: string[];
}

export interface RunningSyncServer {
  url: string;
  port: number;
  app: SyncApp;
  db: ServiceDb;
  auth: AuthService;
  close(): Promise<void>;
}

export async function startSyncServer(options: SyncServerOptions): Promise<RunningSyncServer> {
  const dbOptions: ServiceDbOptions = {
    filename: options.database ?? ':memory:',
    ...(options.now ? { now: options.now } : {}),
  };
  const db = new ServiceDb(dbOptions);
  const auth = createAuthService(db, options.passkey);
  const app = createApp({
    db,
    auth,
    allowedOrigins: options.allowedOrigins ?? [options.passkey.origin],
  });

  const hostname = options.hostname ?? '127.0.0.1';
  const server = serve({ fetch: app.fetch, port: options.port ?? 0, hostname });

  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });

  const address = server.address() as AddressInfo | null;
  const port = address?.port ?? options.port ?? 0;

  return {
    url: `http://${hostname}:${port}`,
    port,
    app,
    db,
    auth,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      db.close();
    },
  };
}
