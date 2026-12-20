/**
 * Local backup and restore (WP6-A2).
 *
 * The backup is a single SQLite file: the live database plus two tables that the
 * live database does not have — `backup_meta` and `backup_blobs`. That choice is
 * the whole design, so it is worth stating why:
 *
 *  - A zip would need a compression dependency this repository deliberately does
 *    not carry, and a custom binary container would be a file the user cannot
 *    open — which defeats the point of a backup in a local-first product.
 *  - Attachments live *outside* the database (IndexedDB or a files directory),
 *    so exporting `store.export()` alone would silently drop every photo, PDF
 *    and whiteboard thumbnail. They are carried inside `backup_blobs`.
 *
 * Restore never writes anything before the file has been opened and read back on
 * a throwaway driver, so a corrupt or foreign file cannot replace live data.
 */
import { SqlStore, MIGRATIONS, type SqlDriver } from '@stream/db';
import type { AppPlatform } from '../platform/types';
import type { GuardStore } from './restore-guard';

export const BACKUP_FORMAT = 'stream-backup/1';

const META_TABLE = 'backup_meta';
const BLOB_TABLE = 'backup_blobs';

/** Tables that must exist for a file to be usable as a Stream database. */
const REQUIRED_TABLES = ['spaces', 'nodes', 'notes', 'ops', 'meta'];

export class BackupError extends Error {
  constructor(
    readonly code:
      | 'not-sqlite'
      | 'corrupt'
      | 'not-a-backup'
      | 'too-new'
      | 'missing-tables'
      | 'empty'
      | 'unsupported',
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

export interface BackupAttachment {
  id: string;
  name: string;
  mime: string;
  sha256: string;
  bytes: Uint8Array;
}

export interface BackupManifest {
  format: string;
  createdAt: number;
  schemaVersion: number;
  counts: Record<string, number>;
  attachments: number;
  /** Attachments whose bytes are not on this device; recorded, not fatal. */
  missingAttachments: number;
}

export interface BackupResult {
  bytes: Uint8Array;
  manifest: BackupManifest;
}

export interface InspectedBackup {
  manifest: BackupManifest;
  /** Database bytes with the two backup tables removed. */
  database: Uint8Array;
  attachments: BackupAttachment[];
}

export interface BackupDeps {
  store: SqlStore;
  platform: AppPlatform;
}

const currentSchemaVersion = () => MIGRATIONS.at(-1)?.version ?? 0;

/* ------------------------------------------------------------------ */
/* Build                                                               */
/* ------------------------------------------------------------------ */

export async function buildBackup({ store, platform }: BackupDeps): Promise<BackupResult> {
  const live = store.export();
  if (!live) throw new BackupError('unsupported', 'this platform cannot export the database');

  const rows = await store.listAllAttachments();
  const attachments: Array<{
    id: string;
    name: string;
    mime: string;
    sha256: string;
    bytes: Uint8Array;
  }> = [];
  let missing = 0;
  for (const row of rows) {
    const bytes = await platform.attachments.bytes(row.id);
    if (!bytes) {
      missing += 1;
      continue;
    }
    attachments.push({
      id: row.id,
      name: row.fileName,
      mime: row.mimeType,
      sha256: row.sha256,
      bytes,
    });
  }

  const stats = await store.stats();
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    createdAt: Date.now(),
    schemaVersion: currentSchemaVersion(),
    counts: {
      spaces: stats.spaces,
      nodes: stats.nodes,
      notes: stats.notes,
      feedItems: stats.feedItems,
      ops: stats.ops,
    },
    attachments: attachments.length,
    missingAttachments: missing,
  };

  const scratch = await platform.database.scratch(live);
  try {
    scratch.exec(
      `CREATE TABLE IF NOT EXISTS ${META_TABLE} (key TEXT PRIMARY KEY, value TEXT NOT NULL);
       CREATE TABLE IF NOT EXISTS ${BLOB_TABLE} (
         id TEXT PRIMARY KEY, name TEXT, mime TEXT, sha256 TEXT, bytes BLOB NOT NULL
       );`,
    );
    scratch.transaction(() => {
      for (const [key, value] of Object.entries({
        format: manifest.format,
        createdAt: String(manifest.createdAt),
        schemaVersion: String(manifest.schemaVersion),
        counts: JSON.stringify(manifest.counts),
        attachments: String(manifest.attachments),
      })) {
        scratch.run(`INSERT OR REPLACE INTO ${META_TABLE} (key, value) VALUES (?, ?)`, [
          key,
          value,
        ]);
      }
      for (const attachment of attachments) {
        scratch.run(
          `INSERT OR REPLACE INTO ${BLOB_TABLE} (id, name, mime, sha256, bytes) VALUES (?, ?, ?, ?, ?)`,
          [attachment.id, attachment.name, attachment.mime, attachment.sha256, attachment.bytes],
        );
      }
    });

    const bytes = scratch.export?.();
    if (!bytes) throw new BackupError('unsupported', 'the scratch driver cannot export');
    return { bytes, manifest };
  } finally {
    scratch.close();
  }
}

/* ------------------------------------------------------------------ */
/* Inspect                                                             */
/* ------------------------------------------------------------------ */

/** Cheap structural check before opening anything: SQLite files start this way. */
function looksLikeSqlite(bytes: Uint8Array): boolean {
  const magic = 'SQLite format 3\0';
  if (bytes.length < magic.length) return false;
  for (let index = 0; index < magic.length; index += 1) {
    if (bytes[index] !== magic.charCodeAt(index)) return false;
  }
  return true;
}

/**
 * Validates a candidate file and returns a clean database plus its attachments.
 *
 * Nothing is written. Every failure mode the user can hit — wrong file, truncated
 * download, backup from a newer build — throws here, before the live database is
 * touched.
 */
export async function inspectBackup(
  bytes: Uint8Array,
  { platform }: Pick<BackupDeps, 'platform'>,
): Promise<InspectedBackup> {
  if (!looksLikeSqlite(bytes)) {
    throw new BackupError('not-sqlite', 'this file is not a Stream backup');
  }

  let scratch;
  try {
    scratch = await platform.database.scratch(bytes);
  } catch {
    // The header said "SQLite" but the body did not hold up — a truncated or
    // hand-edited file. Same outcome for the user as any other damage.
    throw new BackupError('corrupt', 'the backup file could not be opened');
  }
  try {
    return readBackup(scratch);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    // Anything the SQLite engine throws on a damaged file is the same thing to
    // the user: this file cannot be used. Do not leak "database disk image is
    // malformed" into the UI.
    throw new BackupError('corrupt', 'the backup file is damaged');
  } finally {
    scratch.close();
  }
}

function readBackup(scratch: SqlDriver): InspectedBackup {
  {
    const integrity = scratch.get<{ integrity_check?: string }>('PRAGMA integrity_check');
    if (integrity?.integrity_check !== 'ok') {
      throw new BackupError('corrupt', 'the backup file is damaged');
    }

    const tables = new Set(
      scratch
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name),
    );
    if (!tables.has(META_TABLE)) {
      // A plain Stream database is not a backup: restoring it would look like it
      // worked and then leave the user without their attachments.
      throw new BackupError('not-a-backup', 'this database was not created by the backup command');
    }
    for (const table of REQUIRED_TABLES) {
      if (!tables.has(table)) {
        throw new BackupError('missing-tables', `the backup is missing the "${table}" table`);
      }
    }

    const meta = new Map(
      scratch
        .all<{ key: string; value: string }>(`SELECT key, value FROM ${META_TABLE}`)
        .map((row) => [row.key, row.value]),
    );
    const format = meta.get('format');
    if (format !== BACKUP_FORMAT) {
      throw new BackupError('not-a-backup', `unsupported backup format: ${format ?? 'none'}`);
    }

    const version = Number(
      scratch.get<{ user_version?: number }>('PRAGMA user_version')?.user_version ?? 0,
    );
    if (version > currentSchemaVersion()) {
      throw new BackupError(
        'too-new',
        'this backup was made by a newer version of Stream; update before restoring',
      );
    }

    const attachments: BackupAttachment[] = [];
    if (tables.has(BLOB_TABLE)) {
      for (const row of scratch.all<{
        id: string;
        name: string | null;
        mime: string | null;
        sha256: string | null;
        bytes: Uint8Array;
      }>(`SELECT id, name, mime, sha256, bytes FROM ${BLOB_TABLE}`)) {
        attachments.push({
          id: row.id,
          name: row.name ?? '',
          mime: row.mime ?? 'application/octet-stream',
          sha256: row.sha256 ?? '',
          bytes: row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes),
        });
      }
    }

    const counts = (() => {
      try {
        return JSON.parse(meta.get('counts') ?? '{}') as Record<string, number>;
      } catch {
        return {};
      }
    })();

    const manifest: BackupManifest = {
      format,
      createdAt: Number(meta.get('createdAt') ?? 0),
      schemaVersion: Number(meta.get('schemaVersion') ?? version),
      counts,
      attachments: attachments.length,
      missingAttachments: 0,
    };

    scratch.exec(`DROP TABLE IF EXISTS ${BLOB_TABLE}; DROP TABLE IF EXISTS ${META_TABLE};`);
    const database = scratch.export?.();
    if (!database) throw new BackupError('unsupported', 'the scratch driver cannot export');

    return { manifest, database, attachments };
  }
}

/**
 * Opens the cleaned database the way the app will, to prove it is usable.
 *
 * This is the step that turns "the bytes look like SQLite" into "the app can
 * start on them": schema validation, row parsing and the space query all run on
 * a throwaway driver.
 */
export async function verifyRestorable(
  database: Uint8Array,
  { platform }: Pick<BackupDeps, 'platform'>,
): Promise<{ spaces: number; notes: number }> {
  const scratch = await platform.database.scratch(database);
  try {
    const store = SqlStore.open(scratch, {
      deviceId: 'restore-check',
      deviceName: 'restore-check',
    });
    try {
      const spaces = await store.listSpaces();
      const notes = await store.listNotes();
      if (spaces.length === 0 && notes.length === 0) {
        throw new BackupError('empty', 'this backup contains no spaces or notes');
      }
      return { spaces: spaces.length, notes: notes.length };
    } finally {
      store.close();
    }
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(
      'corrupt',
      error instanceof Error ? error.message : 'the backup is unreadable',
    );
  }
}

/* ------------------------------------------------------------------ */
/* Restore                                                             */
/* ------------------------------------------------------------------ */

export interface RestoreResult {
  manifest: BackupManifest;
  spaces: number;
  notes: number;
}

/**
 * Writes a validated backup over the live data.
 *
 * The caller is responsible for the guard copy and for reloading afterwards —
 * this function only proves and writes. Splitting it that way keeps the
 * dangerous part small enough to reason about.
 */
export async function applyBackup(
  inspected: InspectedBackup,
  { store, platform }: BackupDeps,
): Promise<RestoreResult> {
  const { spaces, notes } = await verifyRestorable(inspected.database, { platform });

  // Raise the sync cursor to the larger of the two. A restored database whose
  // `ops.seq` is behind what this device already pushed would reuse sequence
  // numbers peers have already passed, and those peers would never fetch the new
  // ops. See docs/WP6_A2_BACKUP_DESIGN.md §3.2.
  const floor = store.syncCursor();
  const scratch = await platform.database.scratch(inspected.database);
  let database: Uint8Array;
  try {
    const restoredSeq = Number(
      scratch.get<{ value: string }>("SELECT value FROM meta WHERE key = 'ops.seq'")?.value ?? 0,
    );
    const restoredHlc = scratch.get<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'hlc.last'",
    )?.value;
    if (floor.seq > restoredSeq) {
      scratch.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('ops.seq', ?)", [
        String(floor.seq),
      ]);
    }
    // The same fence for the sync cursor. `ops.seq` only numbers new writes; the
    // vector clock is derived from the ops table, so without this the next sync
    // would ask the relay for this device's own ops between the backup and the
    // restore and quietly undo the restore. Only when the file came from this
    // device: a backup from another device is history this one still needs.
    const restoredDevice = scratch.get<{ value: string }>(
      "SELECT value FROM meta WHERE key = 'device.id'",
    )?.value;
    if (restoredDevice === store.deviceId) {
      const fence = Math.max(floor.seq, restoredSeq);
      if (fence > 0) {
        scratch.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('ops.clockFloor', ?)", [
          String(fence),
        ]);
      }
    }
    if (floor.hlc && (!restoredHlc || restoredHlc < floor.hlc)) {
      scratch.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('hlc.last', ?)", [floor.hlc]);
    }
    const bytes = scratch.export?.();
    if (!bytes) throw new BackupError('unsupported', 'the scratch driver cannot export');
    database = bytes;
  } finally {
    scratch.close();
  }

  // Attachments first: if writing one fails, the database has not been replaced
  // yet and the current state is still intact.
  for (const attachment of inspected.attachments) {
    await platform.attachments.put({ id: attachment.id, bytes: attachment.bytes });
  }

  await platform.database.replace(database);
  return { manifest: inspected.manifest, spaces, notes };
}

/** Suggested file name, stable enough to sort and obvious enough to recognise. */
export function backupFileName(at = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
  return `stream-backup-${stamp}.sqlite`;
}

/** Exposed for tests that need to build a deliberately broken file. */
export type { SqlDriver };

/* ------------------------------------------------------------------ */
/* Orchestration                                                       */
/* ------------------------------------------------------------------ */

export interface RunRestoreOptions extends BackupDeps {
  guard: GuardStore;
  bytes: Uint8Array;
  /** Injected so tests can assert the reload instead of navigating. */
  reload: () => void;
}

/**
 * The whole restore: prove the file, keep a way back, write, reload.
 *
 * The guard and marker are both written before the database is replaced, so
 * a crash during replacement can be recovered on the next boot.
 */
export async function runRestore({
  store,
  platform,
  guard,
  bytes,
  reload,
}: RunRestoreOptions): Promise<RestoreResult> {
  const inspected = await inspectBackup(bytes, { platform });

  let result: RestoreResult;
  try {
    // Drain writes already issued, then capture the rollback copy within the fence.
    await guard.freeze();
    const current = store.export();
    if (!current) throw new BackupError('unsupported', 'the live database cannot export');
    await guard.save({ database: current, at: Date.now() });
    await guard.markPending();
    result = await applyBackup(inspected, { store, platform });
  } catch (error) {
    guard.unfreeze();
    throw error;
  }
  // Once replacement succeeds, the old in-memory database must stay frozen
  // even if the browser cannot reload the document immediately.
  reload();
  return result;
}

/**
 * Settles a restore that was in progress when the app last closed.
 *
 * The marker alone does not mean "roll back": a *successful* restore also leaves
 * one behind. So the live database is probed first — if it opens, the restore
 * worked and the guard is simply discarded. Only when it cannot be opened does
 * the guard get written back.
 */
export async function settleRestore(
  platform: AppPlatform,
  guard: GuardStore,
  reload: () => void,
): Promise<'none' | 'ok' | 'recovered'> {
  if (!(await guard.isPending())) return 'none';

  try {
    const probe = await platform.database.open();
    try {
      probe.get('SELECT COUNT(*) AS n FROM spaces');
    } finally {
      probe.close();
    }
  } catch (error) {
    const saved = await guard.load();
    // Without a valid rollback copy, preserve the marker and the failed file.
    if (!saved) throw error;
    await platform.database.replace(saved.database);
    await guard.clearPending();
    await guard.clear();
    reload();
    return 'recovered';
  }
  // A cleanup error must not trigger a rollback of a healthy restored database.
  await guard.clearPending();
  await guard.clear();
  return 'ok';
}
