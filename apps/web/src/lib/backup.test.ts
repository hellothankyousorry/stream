/**
 * Backup and restore, end to end against real SQLite.
 *
 * The platform is faked — a Map for "where the database is stored" and another
 * for attachment bytes — but the database itself is real: sql.js, the real
 * schema, the real `SqlStore`. Faking the database would prove nothing, because
 * every interesting failure here is about bytes that do not open.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { SqlStore, type SqlDriver } from '@stream/db';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import type { AppPlatform } from '../platform/types';
import {
  BackupError,
  applyBackup,
  buildBackup,
  backupFileName,
  inspectBackup,
  runRestore,
  settleRestore,
  verifyRestorable,
} from './backup';
import type { GuardStore, RestoreGuard } from './restore-guard';

const require = createRequire(import.meta.url);
const locateFile = (file: string) => require.resolve(`sql.js/dist/${file}`);

interface Harness {
  platform: AppPlatform;
  store: SqlStore;
  live: () => Uint8Array | undefined;
  blobs: Map<string, Uint8Array>;
}

async function harness(): Promise<Harness> {
  let liveBytes: Uint8Array | undefined;
  const blobs = new Map<string, Uint8Array>();

  const scratch = (bytes?: Uint8Array) => createSqlJsDriver({ data: bytes, locateFile });

  const platform = {
    kind: 'web',
    database: {
      describe: () => 'test',
      open: async () => scratch(liveBytes),
      persist: async (driver: SqlDriver) => {
        liveBytes = driver.export?.();
      },
      scratch,
      replace: async (bytes: Uint8Array) => {
        liveBytes = bytes;
      },
    },
    attachments: {
      describe: () => 'test',
      put: async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
        blobs.set(id, bytes);
      },
      bytes: async (id: string) => blobs.get(id) ?? null,
      url: async () => null,
      remove: async (id: string) => {
        blobs.delete(id);
      },
      release: () => {},
    },
    saveBackup: async () => 'saved.sqlite',
    saveFile: async () => 'saved.md',
  } as unknown as AppPlatform;

  const driver = await scratch();
  const store = SqlStore.open(driver, { deviceId: 'device-a', deviceName: 'test' });

  return { platform, store, live: () => liveBytes, blobs };
}

function guardStore(): GuardStore & {
  saved: RestoreGuard | null;
  pending: boolean;
  frozen: boolean;
} {
  const state = {
    saved: null as RestoreGuard | null,
    pending: false,
    frozen: false,
    freeze() {
      state.frozen = true;
    },
    unfreeze() {
      state.frozen = false;
    },
    async save(guard: RestoreGuard) {
      state.saved = guard;
    },
    async load() {
      return state.saved;
    },
    async clear() {
      state.saved = null;
    },
    async markPending() {
      state.pending = true;
    },
    async isPending() {
      return state.pending;
    },
    async clearPending() {
      state.pending = false;
    },
  };
  return state;
}

async function seed(
  store: SqlStore,
  blobs: Map<string, Uint8Array>,
): Promise<{ noteId: string; attachmentId: string }> {
  const space = await store.createSpace({ name: '书房' });
  const note = await store.createNote({
    title: '备份测试',
    text: '正文里有 **粗体** 与公式 $E = mc^2$。',
    spaceId: space.id,
  });
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const attachment = await store.createAttachment({
    nodeId: note.node.id,
    fileName: 'photo.png',
    mimeType: 'image/png',
    byteSize: bytes.length,
    sha256: 'a'.repeat(64),
    blobKey: 'a'.repeat(64),
  });
  blobs.set(attachment.id, bytes);
  return { noteId: note.node.id, attachmentId: attachment.id };
}

describe('building a backup', () => {
  it('carries the database and the attachment bytes', async () => {
    const { store, platform, blobs } = await harness();
    const { noteId, attachmentId } = await seed(store, blobs);

    const { bytes, manifest } = await buildBackup({ store, platform });

    expect(manifest.format).toBe('stream-backup/1');
    expect(manifest.counts.notes).toBe(1);
    expect(manifest.attachments).toBe(1);
    expect(manifest.missingAttachments).toBe(0);
    expect(bytes.length).toBeGreaterThan(0);

    const inspected = await inspectBackup(bytes, { platform });
    expect(inspected.attachments).toHaveLength(1);
    expect(inspected.attachments[0]?.id).toBe(attachmentId);
    expect(Array.from(inspected.attachments[0]!.bytes)).toEqual([1, 2, 3, 4, 5]);

    // The cleaned database still holds the note.
    const check = await platform.database.scratch(inspected.database);
    const reopened = SqlStore.open(check, { deviceId: 'check', deviceName: 'check' });
    const notes = await reopened.listNotes();
    expect(notes.map((entry) => entry.node.id)).toContain(noteId);
    reopened.close();
  });

  it('records attachments whose bytes are missing instead of failing', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    blobs.clear(); // bytes gone: a synced reference without a download

    const { manifest } = await buildBackup({ store, platform });
    expect(manifest.attachments).toBe(0);
    expect(manifest.missingAttachments).toBe(1);
  });

  it('names files so they sort chronologically', () => {
    const name = backupFileName(new Date(2026, 11, 13, 9, 5));
    expect(name).toBe('stream-backup-20261213-0905.sqlite');
  });
});

describe('rejecting a file before touching live data', () => {
  it('refuses something that is not SQLite at all', async () => {
    const { platform } = await harness();
    const text = new TextEncoder().encode('这不是备份');
    await expect(inspectBackup(text, { platform })).rejects.toMatchObject({ code: 'not-sqlite' });
  });

  it('refuses a plain Stream database, which has no attachments in it', async () => {
    const { store, platform } = await harness();
    await store.createSpace({ name: '书房' });
    const plain = store.export()!;

    await expect(inspectBackup(plain, { platform })).rejects.toMatchObject({
      code: 'not-a-backup',
    });
  });

  it('refuses a truncated backup', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    const half = bytes.slice(0, Math.floor(bytes.length / 2));

    await expect(inspectBackup(half, { platform })).rejects.toBeInstanceOf(BackupError);
  });

  it('refuses a backup written by a newer schema', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });

    // Pretend the file came from a build with a schema we do not know.
    const scratch = await platform.database.scratch(bytes);
    scratch.exec('PRAGMA user_version = 99');
    const newer = scratch.export!();
    scratch.close();

    await expect(inspectBackup(newer, { platform })).rejects.toMatchObject({ code: 'too-new' });
  });

  it('refuses a backup with no content', async () => {
    const { store, platform } = await harness();
    // A real Stream database that happens to be empty, marked as a backup.
    const empty = store.export()!;
    const scratch = await platform.database.scratch(empty);
    scratch.exec(
      `CREATE TABLE backup_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
       INSERT INTO backup_meta VALUES ('format', 'stream-backup/1');`,
    );
    const bytes = scratch.export!();
    scratch.close();

    const inspected = await inspectBackup(bytes, { platform });
    await expect(verifyRestorable(inspected.database, { platform })).rejects.toMatchObject({
      code: 'empty',
    });
  });
});

describe('applying a backup', () => {
  it('round-trips notes, spaces and attachment bytes', async () => {
    const { store, platform, blobs } = await harness();
    const { noteId, attachmentId } = await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });

    // Wipe the live data, then restore.
    await store.createSpace({ name: '要消失的空间' });
    await store.deleteNode(noteId);
    blobs.clear();

    const inspected = await inspectBackup(bytes, { platform });
    const result = await applyBackup(inspected, { store, platform });

    expect(result.spaces).toBeGreaterThan(0);
    expect(result.notes).toBe(1);

    // The live store is still the old instance; what matters is what was written
    // to the platform, so open it the way the app will.
    const reopened = await platform.database.open();
    const restored = SqlStore.open(reopened, { deviceId: 'device-a', deviceName: 'test' });
    const notes = await restored.listNotes();
    expect(notes.map((entry) => entry.node.id)).toContain(noteId);
    expect(notes[0]?.note.text).toContain('$E = mc^2$');
    expect(blobs.get(attachmentId)).toBeDefined();
    restored.close();
  });

  it('never lets the op sequence go backwards', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });

    // More writes after the backup: this device is now ahead of the file.
    for (let index = 0; index < 3; index += 1) {
      await store.createNote({ title: `之后 ${index}`, text: '正文' });
    }
    const before = store.syncCursor().seq;
    expect(before).toBeGreaterThan(0);

    const inspected = await inspectBackup(bytes, { platform });
    await applyBackup(inspected, { store, platform });

    const reopened = await platform.database.open();
    const restored = SqlStore.open(reopened, { deviceId: 'device-a', deviceName: 'test' });
    expect(restored.syncCursor().seq).toBeGreaterThanOrEqual(before);
    restored.close();
  });

  it('fences this device past the history it restored away', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });

    for (let index = 0; index < 3; index += 1) {
      await store.createNote({ title: `之后 ${index}`, text: '正文' });
    }
    const before = store.vectorClock()['device-a'] ?? 0;

    const inspected = await inspectBackup(bytes, { platform });
    await applyBackup(inspected, { store, platform });

    const reopened = await platform.database.open();
    const restored = SqlStore.open(reopened, { deviceId: 'device-a', deviceName: 'test' });
    // Without the fence the clock would be the backup's, the next sync would ask
    // the relay for the device's own discarded ops, and the restore would undo
    // itself. See docs/WP6_A3_SYNC_DESIGN.md §8.
    expect(restored.vectorClock()['device-a']).toBeGreaterThanOrEqual(before);
    restored.close();
  });

  it('does not fence a backup that came from another device', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });

    // Same file, different device: those ops are history this device still
    // needs, so claiming them would silently skip them on the first sync.
    const inspected = await inspectBackup(bytes, { platform });
    const driver = await platform.database.scratch();
    const newcomer = SqlStore.open(driver, { deviceId: 'device-b', deviceName: 'newcomer' });
    await applyBackup(inspected, { store: newcomer, platform });
    newcomer.close();

    const written = await platform.database.open();
    const fence = written.get<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'ops.clockFloor'",
    );
    written.close();
    expect(fence).toBeUndefined();
  });

  it('writes attachments idempotently', async () => {
    const { store, platform, blobs } = await harness();
    const { attachmentId } = await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });

    const inspected = await inspectBackup(bytes, { platform });
    await applyBackup(inspected, { store, platform });
    await applyBackup(inspected, { store, platform });

    expect(blobs.size).toBe(1);
    expect(blobs.get(attachmentId)).toBeDefined();
  });
});

describe('restore guard', () => {
  it('keeps the previous database and clears the marker after a healthy boot', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    const guard = guardStore();
    let reloads = 0;

    await runRestore({
      store,
      platform,
      guard,
      bytes,
      reload: () => {
        reloads += 1;
      },
    });
    expect(reloads).toBe(1);
    expect(guard.pending).toBe(true);
    expect(guard.saved).not.toBeNull();

    const settled = await settleRestore(platform, guard, () => {});
    expect(settled).toBe('ok');
    expect(guard.pending).toBe(false);
    expect(guard.saved).toBeNull();
  });

  it('puts the previous database back when the restored one will not open', async () => {
    const { store, platform, blobs } = await harness();
    const { noteId } = await seed(store, blobs);
    const guard = guardStore();

    // Simulate "the write landed but the file is unusable".
    const before = store.export()!;
    await guard.save({ database: before, at: Date.now() });
    await guard.markPending();
    await platform.database.replace(new Uint8Array([1, 2, 3, 4]));

    const settled = await settleRestore(platform, guard, () => {});
    expect(settled).toBe('recovered');
    expect(guard.pending).toBe(false);

    const reopened = await platform.database.open();
    const restored = SqlStore.open(reopened, { deviceId: 'device-a', deviceName: 'test' });
    const notes = await restored.listNotes();
    expect(notes.map((entry) => entry.node.id)).toContain(noteId);
    restored.close();
  });

  it('keeps the restored database when clearing the restore marker fails', async () => {
    const { store, platform, blobs, live } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    await store.createNote({ title: 'later note', text: 'after backup' });
    const guard = guardStore();
    await runRestore({ store, platform, guard, bytes, reload: () => {} });
    const restored = live()?.slice();
    expect(restored).not.toEqual(guard.saved?.database);
    guard.clearPending = async () => {
      throw new Error('marker write failed');
    };

    await expect(settleRestore(platform, guard, () => {})).rejects.toThrow('marker write failed');
    expect(live()).toEqual(restored);
    expect(guard.saved).not.toBeNull();
  });

  it('preserves the pending marker when the live database is broken and no guard is available', async () => {
    const { platform, live } = await harness();
    const guard = guardStore();
    const broken = new Uint8Array([1, 2, 3, 4]);
    await guard.markPending();
    await platform.database.replace(broken);

    await expect(settleRestore(platform, guard, () => {})).rejects.toThrow();
    expect(guard.pending).toBe(true);
    expect(live()).toEqual(broken);
  });

  it('blocks background writes while the restore commits', async () => {
    // The app persists after every sync tick (5 s) and after every local write.
    // One of those landing between "new database written" and "page reloads"
    // would put the old database back — this is that window, closed.
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    const guard = guardStore();

    await runRestore({ store, platform, guard, bytes, reload: () => {} });
    expect(guard.frozen).toBe(true);
  });

  it('captures the rollback copy after draining existing writes', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    const guard = guardStore();
    guard.freeze = async () => {
      guard.frozen = true;
      await store.createNote({ title: 'last issued write', text: 'before commit' });
    };

    await runRestore({ store, platform, guard, bytes, reload: () => {} });
    const driver = await platform.database.scratch(guard.saved!.database);
    const previous = SqlStore.open(driver, { deviceId: 'device-a' });
    try {
      expect((await previous.listNotes()).map((entry) => entry.node.title)).toContain(
        'last issued write',
      );
    } finally {
      previous.close();
    }
  });

  it('keeps the old database frozen if reload fails after replacement', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    const guard = guardStore();
    await expect(
      runRestore({
        store,
        platform,
        guard,
        bytes,
        reload: () => {
          throw new Error('reload failed');
        },
      }),
    ).rejects.toThrow('reload failed');
    expect(guard.frozen).toBe(true);
    expect(guard.pending).toBe(true);
  });

  it('releases the block when the write fails, so the app keeps saving', async () => {
    const { store, platform, blobs } = await harness();
    await seed(store, blobs);
    const { bytes } = await buildBackup({ store, platform });
    const guard = guardStore();

    platform.database.replace = async () => {
      throw new Error('disk full');
    };

    await expect(runRestore({ store, platform, guard, bytes, reload: () => {} })).rejects.toThrow(
      'disk full',
    );
    expect(guard.frozen).toBe(false);
  });

  it('does nothing when no restore was in progress', async () => {
    const { platform } = await harness();
    const guard = guardStore();
    expect(await settleRestore(platform, guard, () => {})).toBe('none');
  });
});
