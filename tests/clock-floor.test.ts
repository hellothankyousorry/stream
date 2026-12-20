/**
 * The restore fence, all five ways it can be asked to behave.
 *
 * A restore replaces a database with older bytes, but the sync cursor is derived
 * from the ops table — so without a fence the next sync asks the relay for this
 * device's own discarded ops and silently undoes the restore. The fence raises
 * *this device's* clock only; every other device's history must still arrive.
 *
 * These run against a real server, real SQLite files and the real backup module.
 * They are not a substitute for clicking the same flow in the installed app —
 * that is recorded separately as unverified in docs/WP6_DESKTOP_VALIDATION.md.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SqlStore } from '@stream/db';
import { sha256Hex } from '@stream/crypto';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import { MemoryVault } from '@stream/identity';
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

let origin: string;
let port: number;
let databaseFile: string;
let tempDirectory: string;
let server: RunningSyncServer;
let laptop: TestDevice;

const directories: string[] = [];
const attachmentStores = new Map<string, Map<string, Uint8Array>>();

/** A device whose database is a file, so a restore can replace it like the app does. */
async function fileDevice(name: string) {
  const directory = await mkdtemp(join(tmpdir(), 'stream-fence-'));
  directories.push(directory);
  const databasePath = join(directory, 'stream.sqlite');
  const attachments = new Map<string, Uint8Array>();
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
  const device = {
    client,
    store,
    vault,
    databasePath,
    get id() {
      return client.device.id;
    },
  };
  attachmentStores.set(databasePath, attachments);
  return device;
}

type FileDevice = Awaited<ReturnType<typeof fileDevice>>;

function platformFor(databasePath: string): AppPlatform {
  const blobs = attachmentStores.get(databasePath) ?? new Map<string, Uint8Array>();
  attachmentStores.set(databasePath, blobs);
  return {
    kind: 'desktop',
    database: {
      describe: () => databasePath,
      open: async () => createNodeSqliteDriver(databasePath),
      persist: async () => {},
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
      put: async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
        blobs.set(id, bytes.slice());
      },
      bytes: async (id: string) => blobs.get(id)?.slice() ?? null,
      url: async () => null,
      remove: async () => {},
      release: () => {},
    },
    saveBackup: async () => null,
    saveFile: async () => null,
  } as unknown as AppPlatform;
}

async function backupOf(device: FileDevice): Promise<Uint8Array> {
  const platform = platformFor(device.databasePath);
  const { bytes } = await buildBackup({ store: device.store, platform });
  return bytes;
}

/**
 * Closes the store, writes the backup over the file, and reopens it — the same
 * sequence the app runs (close, replace, reload).
 */
async function restoreOver(device: FileDevice, bytes: Uint8Array): Promise<SqlStore> {
  const platform = platformFor(device.databasePath);
  const cursor = device.store.syncCursor();
  const deviceId = device.store.deviceId;
  device.store.close();

  const inspected = await inspectBackup(bytes, { platform });
  await applyBackup(inspected, {
    store: { deviceId, syncCursor: () => cursor } as unknown as SqlStore,
    platform,
  });

  return SqlStore.open(createNodeSqliteDriver(device.databasePath), { deviceId });
}

function titles(store: SqlStore): Promise<string[]> {
  return store.listNotes().then((notes) => notes.map((entry) => entry.node.title));
}

async function syncAll(devices: Array<{ client: SyncClient; store: SqlStore }>): Promise<void> {
  for (let round = 0; round < 2; round += 1) {
    for (const device of devices) await device.client.syncNow(device.store);
  }
}

describe('restore fence (clockFloor)', () => {
  beforeAll(async () => {
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    const temp = await makeTempDatabase();
    tempDirectory = temp.directory;
    databaseFile = temp.database;
    server = await startServer({ port, database: databaseFile, origin });

    laptop = await createDevice(origin, 'Laptop');
    await createAccount(laptop, origin, 'owner');
  });

  afterAll(async () => {
    await server.close().catch(() => {});
    await cleanup(tempDirectory);
    for (const directory of directories) await rm(directory, { recursive: true, force: true });
  });

  it('S1: an old backup from this device stays restored, and other devices still arrive', async () => {
    const phone = await fileDevice('Phone-S1');
    await joinDevice(laptop, phone);

    await phone.store.createNote({ title: '备份基线', text: '在备份里' });
    const backup = await backupOf(phone);

    await phone.store.createNote({ title: '恢复前的写入', text: '会被丢弃' });
    await syncAll([phone, laptop]);
    expect(await titles(laptop.store)).toContain('恢复前的写入');

    const restored = await restoreOver(phone, backup);
    expect(await titles(restored)).toContain('备份基线');
    expect(await titles(restored)).not.toContain('恢复前的写入');

    // No local write after the restore: this is the case where an unfenced
    // clock would pull the discarded op straight back.
    await phone.client.syncNow(restored);
    expect(await titles(restored)).not.toContain('恢复前的写入');

    // Another device's work is a different clock entry and must still arrive.
    await laptop.store.createNote({ title: '别人的工作', text: '正文' });
    await laptop.client.syncNow(laptop.store);
    await phone.client.syncNow(restored);
    expect(await titles(restored)).toContain('别人的工作');

    restored.close();
  });

  it('S2: writing immediately after a restore keeps numbering forward and still syncs', async () => {
    const phone = await fileDevice('Phone-S2');
    await joinDevice(laptop, phone);

    await phone.store.createNote({ title: '基线 S2', text: '在备份里' });
    const backup = await backupOf(phone);
    await phone.store.createNote({ title: '被丢弃的 S2', text: '正文' });
    await syncAll([phone, laptop]);
    const beforeRestore = phone.store.syncCursor();

    const restored = await restoreOver(phone, backup);
    expect(restored.syncCursor().seq).toBeGreaterThanOrEqual(beforeRestore.seq);
    expect(beforeRestore.hlc).not.toBeNull();
    expect(restored.syncCursor().hlc! >= beforeRestore.hlc!).toBe(true);
    // Write immediately, before any sync: the new op must not reuse a number the
    // relay has already passed.
    const fresh = await restored.createNote({ title: '恢复后立刻写的', text: '正文' });
    expect(fresh.node.id).toBeTruthy();
    expect(restored.syncCursor().seq).toBeGreaterThan(beforeRestore.seq);
    expect(restored.syncCursor().hlc! > beforeRestore.hlc!).toBe(true);

    await syncAll([{ client: phone.client, store: restored }, laptop]);

    expect(await titles(restored)).toContain('恢复后立刻写的');
    expect(await titles(restored)).not.toContain('被丢弃的 S2');
    expect(await titles(laptop.store)).toContain('恢复后立刻写的');

    restored.close();
  });

  it('S3: a backup from another device is not fenced — that history is still needed', async () => {
    const phone = await fileDevice('Phone-S3');
    await joinDevice(laptop, phone);

    // The phone builds its own history first, and pushes it. The laptop does not
    // sync yet, so its backup will not contain this note — which is what makes
    // the next assertion meaningful.
    await phone.store.createNote({ title: '手机自己的历史', text: '正文' });
    await phone.client.syncNow(phone.store);

    // The laptop's history, taken before the phone has any of it.
    await laptop.store.createNote({ title: '笔记本的历史 A', text: '正文' });
    const laptopBackup = await buildBackup({
      store: laptop.store,
      platform: platformFor(laptop.store.deviceId + '.unused'),
    });
    await laptop.store.createNote({ title: '笔记本的历史 B', text: '正文' });
    await laptop.client.syncNow(laptop.store);

    // Restore the laptop's file onto the phone: different device, so no fence.
    const restored = await restoreOver(phone, laptopBackup.bytes);
    expect(await titles(restored)).toContain('笔记本的历史 A');
    expect(await titles(restored)).not.toContain('手机自己的历史');

    await syncAll([{ client: phone.client, store: restored }, laptop]);

    // B was written after the backup and belongs to the laptop's history, which
    // this device has not seen yet. Fencing would have skipped it.
    expect(await titles(restored)).toContain('笔记本的历史 B');
    // And the phone's own earlier work comes back, because that clock entry was
    // never raised.
    expect(await titles(restored)).toContain('手机自己的历史');

    restored.close();
  });

  it('restores A backup and attachment bytes on B, then converges with later A writes', async () => {
    const laptopFile = await fileDevice('Laptop-A2-cross-device');
    const phone = await fileDevice('Phone-A2-cross-device');
    await createAccount(laptopFile, origin, 'a2-cross-device-owner');
    await joinDevice(laptopFile, phone);

    const note = await laptopFile.store.createNote({ title: '设备 A 备份内容', text: '备份正文' });
    const payload = new TextEncoder().encode('WP6-A2 attachment bytes from device A');
    const digest = await sha256Hex(payload);
    const bodyDigest = await sha256Hex(new TextEncoder().encode(note.note.text));
    const attachment = await laptopFile.store.createAttachment({
      nodeId: note.node.id,
      fileName: 'evidence.txt',
      mimeType: 'text/plain',
      byteSize: payload.length,
      sha256: digest,
      blobKey: digest,
    });
    await platformFor(laptopFile.databasePath).attachments.put({
      id: attachment.id,
      bytes: payload,
    });

    const backup = await backupOf(laptopFile);
    const restored = await restoreOver(phone, backup);
    expect(await titles(restored)).toContain('设备 A 备份内容');
    const restoredNote = (await restored.listNotes()).find(
      (entry) => entry.node.id === note.node.id,
    );
    expect(restoredNote).toBeDefined();
    expect(await sha256Hex(new TextEncoder().encode(restoredNote!.note.text))).toBe(bodyDigest);
    expect(await restored.listAttachments(note.node.id)).toContainEqual(
      expect.objectContaining({ id: attachment.id, fileName: 'evidence.txt', sha256: digest }),
    );
    const restoredBytes = await platformFor(phone.databasePath).attachments.bytes(attachment.id);
    expect(restoredBytes).toEqual(payload);
    expect(await sha256Hex(restoredBytes!)).toBe(digest);

    await laptopFile.store.createNote({ title: '设备 A 备份后的新内容', text: '后续同步' });
    await syncAll([
      { client: laptopFile.client, store: laptopFile.store },
      { client: phone.client, store: restored },
    ]);
    expect(await titles(restored)).toContain('设备 A 备份后的新内容');

    restored.close();
    laptopFile.store.close();
  });

  it('S4: backing up a restored database and restoring it again is stable', async () => {
    const phone = await fileDevice('Phone-S4');
    await joinDevice(laptop, phone);

    await phone.store.createNote({ title: '基线 S4', text: '正文' });
    const first = await backupOf(phone);

    await phone.store.createNote({ title: '被丢弃的 S4', text: '正文' });
    await syncAll([phone, laptop]);

    const restored = await restoreOver(phone, first);
    const clockAfterFirst = restored.vectorClock()[phone.id] ?? 0;

    // Backup the fenced database, then restore that.
    const second = await buildBackup({
      store: restored,
      platform: platformFor(phone.databasePath),
    });
    const restoredAgain = await restoreOver({ ...phone, store: restored }, second.bytes);

    expect(await titles(restoredAgain)).toContain('基线 S4');
    expect(await titles(restoredAgain)).not.toContain('被丢弃的 S4');
    // The fence survives the round trip instead of decaying to the ops table.
    expect(restoredAgain.vectorClock()[phone.id] ?? 0).toBeGreaterThanOrEqual(clockAfterFirst);

    await phone.client.syncNow(restoredAgain);
    expect(await titles(restoredAgain)).not.toContain('被丢弃的 S4');

    restoredAgain.close();
  });

  it('S5: a fenced device does not remove its history from the account', async () => {
    const phone = await fileDevice('Phone-S5');
    await joinDevice(laptop, phone);

    await phone.store.createNote({ title: '基线 S5', text: '正文' });
    const backup = await backupOf(phone);

    await phone.store.createNote({ title: '只在手机上写过', text: '正文' });
    await syncAll([phone, laptop]);
    expect(await titles(laptop.store)).toContain('只在手机上写过');

    // The phone discards its own write locally.
    const restored = await restoreOver(phone, backup);
    await phone.client.syncNow(restored);
    expect(await titles(restored)).not.toContain('只在手机上写过');

    // A third device joining now must still receive it: the fence is a local
    // claim about this device, not a deletion from the relay.
    const tablet = await fileDevice('Tablet-S5');
    await joinDevice(laptop, tablet);
    await syncAll([tablet, laptop]);

    expect(await titles(tablet.store)).toContain('只在手机上写过');

    restored.close();
    tablet.store.close();
  });
});
