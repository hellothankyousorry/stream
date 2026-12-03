/**
 * Browser implementation of the platform surface.
 *
 * Two things are true here and only here:
 *
 *  - the database is WASM SQLite whose durable form is a whole-file snapshot in
 *    IndexedDB, so `persist` rewrites everything;
 *  - secrets are wrapped by a key the page cannot export (ADR-0016), which is
 *    the best a browser can do and is not a keychain.
 *
 * Nothing in this file is Stream's business logic — moving it must not change
 * how anything behaves, and the sync and store suites prove that it does not.
 */
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import type { SqlDriver } from '@stream/db';
import type { SecretVault } from '@stream/identity';
import { loadSnapshot, saveSnapshot } from '../lib/idb';
import { createBrowserVault } from '../lib/vault';
import type { AppPlatform, DatabaseBackend } from './types';

const database: DatabaseBackend = {
  describe: () => '浏览器存储（IndexedDB 快照）',

  async open(): Promise<SqlDriver> {
    // A missing or unreadable snapshot is a first run, not a failure: there is
    // nothing to recover and starting empty is the only useful behaviour.
    const snapshot = await loadSnapshot().catch(() => null);
    return createSqlJsDriver({ data: snapshot ?? undefined, locateFile: () => wasmUrl });
  },

  async persist(driver: SqlDriver): Promise<void> {
    const bytes = driver.export?.();
    if (bytes) await saveSnapshot(bytes);
  },
};

/**
 * Hands the bytes to the browser's download flow.
 *
 * A browser cannot choose a path on the user's behalf, so "where it went" is
 * the download directory the user configured. Returning the filename keeps the
 * caller honest about not knowing the absolute path.
 */
async function saveBackup(bytes: Uint8Array, suggestedName: string): Promise<string | null> {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/vnd.sqlite3' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = suggestedName;
  anchor.click();
  // Revoked on the next tick: revoking synchronously can cancel the download in
  // some browsers before it starts.
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return suggestedName;
}

export function createWebPlatform(): AppPlatform {
  return {
    kind: 'web',
    label: '浏览器',
    createVault: async (): Promise<SecretVault> => createBrowserVault(),
    database,
    saveBackup,
  };
}
