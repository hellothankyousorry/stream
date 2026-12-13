/**
 * Push notifications against a real service and real clients.
 *
 * Everything here is real: a real HTTP listener, real SSE connections over it,
 * real SQLite, real encryption. Nothing is a mocked event — a test that fires
 * `onNotify` by hand would prove only that the callback is wired, which is the
 * part least likely to break.
 *
 * The claim being tested is deliberately narrow: a notification makes the other
 * device *look*, and looking is what moves data. A notification that arrives but
 * is never acted on must leave the receiver unchanged.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlStore } from '@stream/db';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import { MemoryVault } from '@stream/identity';
import { NotificationStream, type StreamNotification } from '@stream/sync';
import { SyncClient } from '@stream/sync/service';
import type { RunningSyncServer } from '@stream/sync-server';
import {
  cleanup,
  createAccount,
  createDevice,
  freePort,
  joinDevice,
  makeTempDatabase,
  startServer,
  type TestDevice,
} from './support/test-server.js';
import { applyBackup, buildBackup, inspectBackup } from '../apps/web/src/lib/backup.js';
import type { AppPlatform } from '../apps/web/src/platform/types.js';

const require = createRequire(import.meta.url);
const USER_NAME = 'owner';

let origin: string;
let port: number;
let databaseFile: string;
let tempDirectory: string;
let server: RunningSyncServer;

let laptop: TestDevice;
let phone: TestDevice;

const openStreams: NotificationStream[] = [];

async function boot(): Promise<void> {
  server = await startServer({ port, database: databaseFile, origin });
}

/** Opens a real notification stream for a device and records what arrives. */
function watch(device: TestDevice): { stream: NotificationStream; seen: StreamNotification[] } {
  const target = device.client.notificationTarget();
  if (!target) throw new Error('device is not enrolled');
  const seen: StreamNotification[] = [];
  const stream = new NotificationStream({
    url: target.url,
    token: target.token,
    onNotify: (notification) => seen.push(notification),
    backoff: { initialMs: 100, maxMs: 400 },
  });
  stream.start();
  openStreams.push(stream);
  return { stream, seen };
}

async function waitFor(condition: () => boolean, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('condition was not met in time');
}

function titles(store: SqlStore): Promise<string[]> {
  return store.listNotes().then((notes) => notes.map((entry) => entry.node.title));
}

describe('push notifications', () => {
  beforeAll(async () => {
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    const temp = await makeTempDatabase();
    tempDirectory = temp.directory;
    databaseFile = temp.database;
    await boot();

    laptop = await createDevice(origin, 'Laptop');
    await createAccount(laptop, origin, USER_NAME);
    phone = await createDevice(origin, 'Phone');
    await joinDevice(laptop, phone);
  });

  it('tells the other device to look, without carrying the data itself', async () => {
    const { stream, seen } = watch(phone);
    await waitFor(() => stream.state === 'open');

    await laptop.store.createNote({ title: '推送测试', text: '来自笔记本' });
    await laptop.client.syncNow(laptop.store);

    await waitFor(() => seen.length > 0);
    expect(seen[0]?.from).toBe(laptop.id);

    // The notification arrived, and the phone still does not have the note:
    // delivery is not synchronisation.
    expect(await titles(phone.store)).not.toContain('推送测试');

    await phone.client.syncNow(phone.store);
    expect(await titles(phone.store)).toContain('推送测试');
  });

  it('does not lose changes made while the stream was down', async () => {
    const { stream, seen } = watch(phone);
    await waitFor(() => stream.state === 'open');
    stream.stop();
    expect(stream.state).toBe('closed');

    for (const title of ['断线一', '断线二', '断线三']) {
      await laptop.store.createNote({ title, text: '正文' });
    }
    await laptop.client.syncNow(laptop.store);

    // Reconnect: the notification only tells the phone to look; the catch-up
    // comes from the ordinary exchange, which is the point of keeping polling.
    const reconnected = watch(phone);
    await waitFor(() => reconnected.stream.state === 'open');
    await phone.client.syncNow(phone.store);

    const seenTitles = await titles(phone.store);
    expect(seenTitles).toEqual(expect.arrayContaining(['断线一', '断线二', '断线三']));
    expect(seen.length).toBe(0);
  });

  it('is idempotent when notifications repeat', async () => {
    watch(phone);

    await laptop.store.createNote({ title: '重复通知', text: '正文' });
    await laptop.client.syncNow(laptop.store);
    // A second exchange with nothing new must not notify, and a repeated sync on
    // the phone must not duplicate anything.
    await laptop.client.syncNow(laptop.store);

    await phone.client.syncNow(phone.store);
    const first = await titles(phone.store);
    const second = await phone.client.syncNow(phone.store);

    expect(second.applied).toBe(0);
    expect(await titles(phone.store)).toEqual(first);
    expect(first.filter((title) => title === '重复通知')).toHaveLength(1);
  });

  it('converges when two devices write at the same time', async () => {
    await laptop.store.createNote({ title: '笔记本并发', text: '甲' });
    await phone.store.createNote({ title: '手机并发', text: '乙' });

    await laptop.client.syncNow(laptop.store);
    await phone.client.syncNow(phone.store);
    await laptop.client.syncNow(laptop.store);
    await phone.client.syncNow(phone.store);

    const onLaptop = await titles(laptop.store);
    const onPhone = await titles(phone.store);
    expect(onLaptop).toContain('手机并发');
    expect(onPhone).toContain('笔记本并发');
  });

  it('reconnects after the service restarts, and closing does not hang', async () => {
    const { stream, seen } = watch(phone);
    await waitFor(() => stream.state === 'open');

    // A live stream is an open connection; `close()` has to end it or this hangs.
    const closed = await Promise.race([
      server.close().then(() => 'closed' as const),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 5_000)),
    ]);
    expect(closed).toBe('closed');
    // The client learns about the closed socket asynchronously; assert the
    // shutdown resolved, then let the stream notice.
    await waitFor(() => stream.state !== 'open', 4_000);

    await boot();
    await waitFor(() => stream.state === 'open', 8_000);

    const before = seen.length;
    await laptop.store.createNote({ title: '重启之后', text: '正文' });
    await laptop.client.syncNow(laptop.store);

    await waitFor(() => seen.length > before, 8_000);
    await phone.client.syncNow(phone.store);
    expect(await titles(phone.store)).toContain('重启之后');
  });
});

// File-level teardown: the restore suite below still needs the service, so this
// must run after every describe, not after the first one.
afterAll(async () => {
  for (const stream of openStreams) stream.stop();
  await server.close().catch(() => {});
  await cleanup(tempDirectory);
});

describe('backup restore and sync', () => {
  /**
   * A device whose database is a file, so a restore can replace it the way the
   * app does: new bytes in, then reopen.
   */
  async function createFileDevice(name: string, databasePath: string) {
    const vault = new MemoryVault();
    const client = await SyncClient.create({
      endpoint: origin,
      vault,
      deviceName: name,
      platform: 'desktop',
    });
    const store = SqlStore.open(createNodeSqliteDriver(databasePath), {
      deviceId: client.device.id,
    });
    return {
      client,
      store,
      vault,
      databasePath,
      get id() {
        return client.device.id;
      },
    };
  }

  it('does not pull back the history a restore deliberately discarded', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stream-restore-'));
    const databasePath = join(directory, 'stream.sqlite');
    const device = await createFileDevice('Restored', databasePath);
    await joinDevice(laptop, device);

    const platform = {
      kind: 'desktop',
      database: {
        describe: () => databasePath,
        open: async () => createNodeSqliteDriver(databasePath),
        persist: async () => {},
        // sql.js reads the same file format and can be handed arbitrary bytes,
        // which is what inspecting a backup needs.
        scratch: async (bytes?: Uint8Array) =>
          createSqlJsDriver({
            ...(bytes ? { data: bytes } : {}),
            locateFile: (file: string) => require.resolve(`sql.js/dist/${file}`),
          }),
        replace: async (bytes: Uint8Array) => {
          await writeFile(databasePath, bytes);
        },
      },
      attachments: {
        describe: () => 'none',
        put: async () => {},
        bytes: async () => null,
        url: async () => null,
        remove: async () => {},
        release: () => {},
      },
      saveBackup: async () => null,
      saveFile: async () => null,
    } as unknown as AppPlatform;

    // A backup with content, so the restore path does not reject it as empty.
    await device.store.createNote({ title: '备份基线', text: '存在于备份' });
    const backup = await buildBackup({ store: device.store, platform });

    // Write something of its own and let the relay keep it.
    await device.store.createNote({ title: '恢复前的写入', text: '会被丢弃' });
    await device.client.syncNow(device.store);
    await laptop.client.syncNow(laptop.store);
    expect(await titles(laptop.store)).toContain('恢复前的写入');

    // Restore: the app closes the store, writes the file, then boots from it.
    const cursor = device.store.syncCursor();
    const deviceId = device.store.deviceId;
    device.store.close();
    const standIn = {
      deviceId,
      syncCursor: () => cursor,
    } as unknown as SqlStore;

    const inspected = await inspectBackup(backup.bytes, { platform });
    await applyBackup(inspected, { store: standIn, platform });

    const restored = SqlStore.open(createNodeSqliteDriver(databasePath), { deviceId });
    expect(await titles(restored)).toContain('备份基线');
    expect(await titles(restored)).not.toContain('恢复前的写入');
    // The fence is what stops the next sync from undoing this.
    expect(restored.vectorClock()[deviceId] ?? 0).toBeGreaterThanOrEqual(cursor.seq);

    await device.client.syncNow(restored);
    expect(await titles(restored)).not.toContain('恢复前的写入');

    // Another device's work still arrives: the fence is scoped to this device.
    await laptop.store.createNote({ title: '别人的工作', text: '正文' });
    await laptop.client.syncNow(laptop.store);
    await device.client.syncNow(restored);
    expect(await titles(restored)).toContain('别人的工作');

    restored.close();
    await rm(directory, { recursive: true, force: true });
  });
});
