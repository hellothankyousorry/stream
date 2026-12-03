/**
 * Standalone entry point: `npm run sync:serve`.
 *
 * Configuration is environment-only so the service can be started from a
 * process manager or a container without a config file to drift out of sync.
 */
import { startSyncServer } from './server.js';

const port = Number(process.env.STREAM_SYNC_PORT ?? 8787);
const database = process.env.STREAM_SYNC_DATABASE ?? './.data/sync.sqlite';
const rpId = process.env.STREAM_RP_ID ?? 'localhost';
const origin = process.env.STREAM_ORIGIN ?? 'http://localhost:5173';

// Extra origins (comma separated) for deployments where the web app and the
// relay are served from different hostnames. The WebAuthn origin above is always
// included; nothing else is.
const extraOrigins = (process.env.STREAM_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter((value) => value !== '');

const server = await startSyncServer({
  port,
  hostname: process.env.STREAM_HOST ?? '127.0.0.1',
  database,
  passkey: {
    rpId,
    rpName: process.env.STREAM_RP_NAME ?? 'Stream',
    origin,
  },
  allowedOrigins: [origin, ...extraOrigins],
});

console.info(`[sync-server] listening on ${server.url}`);
console.info(`[sync-server] rpId=${rpId} origin=${origin} database=${database}`);

const shutdown = async (signal: string) => {
  console.info(`[sync-server] ${signal} received, closing`);
  await server.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
