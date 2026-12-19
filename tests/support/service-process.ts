/**
 * The sync service as a real OS process.
 *
 * `startSyncServer()` in-process is enough for most scenarios, but "the service
 * restarted" must mean a new process reading an old database file — otherwise a
 * test can accidentally pass on state that only exists in memory. This harness
 * spawns the actual CLI entry point (`apps/sync-server/src/cli.ts`) with env-only
 * configuration, waits for `/v1/health`, and can kill and respawn it against the
 * same SQLite file.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

export interface ServiceProcess {
  url: string;
  origin: string;
  port: number;
  pid: number | undefined;
  /** Recent output, for a useful failure message if the service dies. */
  output(): string;
  stop(): Promise<void>;
}

export async function startServiceProcess(options: {
  port: number;
  database: string;
  /** Defaults to 127.0.0.1, matching what the SDK sends as the WebAuthn origin. */
  rpId?: string;
  startupTimeoutMs?: number;
}): Promise<ServiceProcess> {
  const rpId = options.rpId ?? '127.0.0.1';
  const origin = `http://${rpId}:${options.port}`;

  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/sync-server/src/cli.ts'], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      STREAM_SYNC_PORT: String(options.port),
      STREAM_SYNC_DATABASE: options.database,
      STREAM_HOST: rpId,
      STREAM_RP_ID: rpId,
      STREAM_ORIGIN: origin,
      STREAM_RP_NAME: 'Stream Test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let recentOutput = '';
  const append = (chunk: Buffer) => {
    recentOutput = (recentOutput + chunk.toString()).slice(-4000);
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  const output = () => recentOutput;

  let spawnError: Error | undefined;
  child.on('error', (error) => {
    spawnError = error;
  });
  let closed = false;
  // `close` follows both spawn failure and normal exit, after the captured pipes close.
  const done = new Promise<void>((resolve) => {
    child.once('close', () => {
      closed = true;
      resolve();
    });
  });
  const stop = () => stopChild(child, done, () => closed);

  try {
    await waitForHealth(
      origin,
      child,
      () => spawnError,
      done,
      output,
      options.startupTimeoutMs ?? 30_000,
    );
  } catch (error) {
    try {
      await stop();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], String(error), { cause: error });
    }
    throw error;
  }

  return { url: origin, origin, port: options.port, pid: child.pid, output, stop };
}

async function waitForHealth(
  origin: string,
  child: ChildProcess,
  spawnError: () => Error | undefined,
  done: Promise<void>,
  output: () => string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const context = `pid ${child.pid ?? 'unavailable'}`;
  for (;;) {
    const error = spawnError();
    if (error) throw new Error(`sync service failed to spawn (${context})`, { cause: error });
    if (child.exitCode !== null || child.signalCode !== null) {
      await Promise.race([done, setTimeout(5_000, undefined, { ref: false })]);
      throw new Error(
        `sync service exited during boot (${context}, code ${child.exitCode}, signal ${child.signalCode}):\n${output()}`,
      );
    }
    if (Date.now() >= deadline) break;
    try {
      const response = await fetch(`${origin}/v1/health`, {
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      if (response.ok) return;
    } catch {
      // Not listening yet; the child needs a moment to compile TypeScript.
    }
    await setTimeout(Math.min(100, Math.max(0, deadline - Date.now())));
  }
  throw new Error(`sync service did not become healthy (${context}):\n${output()}`);
}

async function stopChild(
  child: ChildProcess,
  done: Promise<void>,
  closed: () => boolean,
): Promise<void> {
  if (closed()) return;
  if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
  }
  const exited = done.then(() => true);
  const wait = () => Promise.race([exited, setTimeout(5_000, false, { ref: false })]);
  if (await wait()) return;
  child.kill('SIGKILL');
  if (!(await wait())) throw new Error(`sync service did not close (pid ${child.pid})`);
}
