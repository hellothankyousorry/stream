/**
 * Local backup and restore.
 *
 * A backup here is **one SQLite file's bytes**, which is also the format the
 * browser driver can open — so a snapshot taken on the desktop can be loaded in
 * the web app and vice versa, and no bespoke archive format has to be invented
 * or maintained.
 *
 * What a backup deliberately does **not** contain: device private keys, the
 * space-key ring, account tokens. Those live in the `SecretVault` (keychain on
 * desktop) and are the reason a lost device is recovered with the recovery
 * phrase rather than with a file copy. Restoring a database therefore restores
 * *data*, not *access* — see ADR-0015.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createNodeSqliteDriver } from './driver/node-sqlite.js';
import { SqlStore } from './store.js';

/** Bytes of a consistent snapshot. Throws when the driver cannot export. */
export function exportDatabase(store: SqlStore): Uint8Array {
  const bytes = store.export();
  if (!bytes) throw new Error('this driver cannot export a database snapshot');
  return bytes;
}

/**
 * Writes bytes to a new file, refusing to touch an existing one.
 *
 * The `wx` flag is the safety property: restoring must never overwrite a live
 * database, because the whole point of a backup is that the original may be the
 * only other copy.
 */
export async function writeDatabaseFile(path: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { flag: 'wx' });
}

/**
 * Restores a snapshot into a fresh database file and opens it.
 *
 * `deviceId` is required and must be the identity this store will write under.
 * Reusing a revoked or abandoned device id would let two writers claim the same
 * sequence range, which the service refuses on purpose (ADR-0003).
 */
export async function restoreStore(input: {
  bytes: Uint8Array;
  path: string;
  deviceId: string;
}): Promise<SqlStore> {
  await writeDatabaseFile(input.path, input.bytes);
  return SqlStore.open(createNodeSqliteDriver(input.path), { deviceId: input.deviceId });
}
