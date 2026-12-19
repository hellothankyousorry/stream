import { createServer } from 'node:net';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanupDiskSuite, closeDiskDevice, createDiskDevice } from './device-dir.js';
import { startServiceProcess, type ServiceProcess } from './service-process.js';
import { freePort } from './test-server.js';

async function expectReleased(port: number, error: unknown): Promise<void> {
  expect(error).toBeInstanceOf(Error);
  const pid = Number((error as Error).message.match(/pid (\d+)/)?.[1]);
  expect(Number.isInteger(pid)).toBe(true);
  expect(() => process.kill(pid, 0)).toThrow('ESRCH');
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve()));
  });
}

describe('disk synchronization harness failure cleanup', () => {
  it('reaps the actual CLI when the health deadline expires', async () => {
    const root = await mkdtemp(join(tmpdir(), 'stream-boot-timeout-'));
    const port = await freePort();
    let service: ServiceProcess | undefined;
    let failure: unknown;
    try {
      service = await startServiceProcess({
        port,
        database: join(root, 'sync.sqlite'),
        startupTimeoutMs: 0,
      });
    } catch (error) {
      failure = error;
    } finally {
      await service?.stop();
      await rm(root, { recursive: true, force: true });
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('did not become healthy');
    await expectReleased(port, failure);
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reports the real CLI boot error and leaves no process or port behind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'stream-boot-failure-'));
    const port = await freePort();
    let service: ServiceProcess | undefined;
    let failure: unknown;
    try {
      // A directory cannot be opened as a SQLite database file.
      service = await startServiceProcess({ port, database: root });
    } catch (error) {
      failure = error;
    } finally {
      await service?.stop();
      await rm(root, { recursive: true, force: true });
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('exited during boot');
    expect((failure as Error).message).toContain('Error:');
    await expectReleased(port, failure);
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 60_000);

  it('allows missing and previously closed devices in partial setup cleanup', async () => {
    const root = await mkdtemp(join(tmpdir(), 'stream-device-cleanup-'));
    const device = await createDiskDevice({ root, name: 'Laptop', endpoint: 'http://127.0.0.1:1' });
    try {
      closeDiskDevice(device);
      expect(() => closeDiskDevice(device)).not.toThrow();
      expect(() => closeDiskDevice(undefined)).not.toThrow();
    } finally {
      await cleanupDiskSuite(root, undefined, device, undefined);
    }
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('attempts remaining cleanup when a service stop fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'stream-partial-cleanup-'));
    const device = await createDiskDevice({ root, name: 'Laptop', endpoint: 'http://127.0.0.1:1' });
    const stopError = new Error('injected stop failure');
    const service: ServiceProcess = {
      url: '',
      origin: '',
      port: 0,
      pid: undefined,
      output: () => '',
      stop: () => Promise.reject(stopError),
    };
    await expect(cleanupDiskSuite(root, service, device, undefined)).rejects.toMatchObject({
      errors: [stopError],
    });
    await expect(device.store.stats()).rejects.toThrow();
    await expect(stat(root)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
