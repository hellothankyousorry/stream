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
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

export interface ServiceProcess {
  url: string;
  origin: string;
  port: number;
  pid: number | undefined;
  /** Recent stderr, for a useful failure message if the service dies. */
  output(): string;
  stop(): Promise<void>;
}

export async function startServiceProcess(options: {
  port: number;
  database: string;
  /** Defaults to 127.0.0.1, matching what the SDK sends as the WebAuthn origin. */
  rpId?: string;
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

  const chunks: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));

  const output = () => chunks.join('').slice(-4000);

  let exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  child.once('exit', (code, signal) => {
    exited = { code, signal };
  });

  await waitForHealth(origin, () => exited, output);

  return {
    url: origin,
    origin,
    port: options.port,
    pid: child.pid,
    output,
    async stop() {
      await stopChild(child, () => exited, output);
    },
  };
}

async function waitForHealth(
  origin: string,
  exited: () => { code: number | null } | null,
  output: () => string,
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const gone = exited();
    if (gone) throw new Error(`sync service exited during boot (code ${gone.code}):\n${output()}`);
    try {
      const response = await fetch(`${origin}/v1/health`);
      if (response.ok) return;
    } catch {
      // Not listening yet; the child needs a moment to compile TypeScript.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`sync service did not become healthy:\n${output()}`);
}

async function stopChild(
  child: ChildProcess,
  exited: () => { code: number | null } | null,
  output: () => string,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const timeout = new Promise<'timeout'>((resolve) => {
    setTimeout(() => resolve('timeout'), 5_000).unref();
  });
  const result = await Promise.race([done.then(() => 'exited' as const), timeout]);
  if (result === 'timeout') {
    child.kill('SIGKILL');
    await done;
  }
  if (exited() === null) await done;
  void output;
}
