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
import { ATTACHMENTS, idbDelete, idbGet, idbPut, loadSnapshot, saveSnapshot } from '../lib/idb';
import { createBrowserVault } from '../lib/vault';
import { webFeedFetcher } from './feed-fetch';
import type { AppPlatform, AttachmentStore, DatabaseBackend } from './types';

const database: DatabaseBackend = {
  describe: () => '浏览器存储（IndexedDB 快照）',

  async acquire(onWaiting): Promise<() => void> {
    if (!navigator.locks) {
      throw new Error(
        '当前浏览器环境无法保护本地数据库的独占写入，请使用支持 Web Locks 的安全环境。',
      );
    }
    onWaiting(true);
    return new Promise<() => void>((resolve, reject) => {
      // Keep the lock until this document unloads or the database fails to open.
      // Locking individual snapshot writes would still allow stale SQLite images.
      void navigator.locks
        .request('stream.database', { mode: 'exclusive' }, () => {
          onWaiting(false);
          return new Promise<void>((release) => resolve(release));
        })
        .catch(reject);
    });
  },

  async open(): Promise<SqlDriver> {
    const snapshot = await loadSnapshot();
    return database.scratch(snapshot ?? undefined);
  },

  async persist(driver: SqlDriver): Promise<void> {
    const bytes = driver.export?.();
    if (bytes) await saveSnapshot(bytes);
  },

  async scratch(bytes?: Uint8Array): Promise<SqlDriver> {
    return createSqlJsDriver({ data: bytes, locateFile: () => wasmUrl });
  },

  async replace(bytes: Uint8Array): Promise<void> {
    await saveSnapshot(bytes);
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
  return saveFile(bytes, suggestedName, 'application/vnd.sqlite3');
}

async function saveFile(
  bytes: Uint8Array,
  suggestedName: string,
  mime: string,
): Promise<string | null> {
  const blob = new Blob([new Uint8Array(bytes)], { type: mime });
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

/**
 * Attachment bytes in IndexedDB, rendered through object URLs.
 *
 * `url` is deliberately async: the store cannot know whether the bytes exist
 * without looking, and a synchronous value would have to mean "assume present".
 */
const attachments: AttachmentStore = {
  describe: () => '浏览器存储（IndexedDB 附件）',

  async put({ id, bytes }): Promise<void> {
    await idbPut(ATTACHMENTS, id, bytes);
  },

  async bytes(id: string): Promise<Uint8Array | null> {
    const value = await idbGet<Uint8Array>(ATTACHMENTS, id);
    return value instanceof Uint8Array ? value : null;
  },

  async url(id: string): Promise<string | null> {
    const bytes = await attachments.bytes(id);
    if (!bytes) return null;
    return URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
  },

  async remove(id: string): Promise<void> {
    await idbDelete(ATTACHMENTS, id);
  },

  release(url: string): void {
    URL.revokeObjectURL(url);
  },
};

export function createWebPlatform(): AppPlatform {
  return {
    kind: 'web',
    label: '浏览器',
    createVault: async (): Promise<SecretVault> => createBrowserVault(),
    database,
    attachments,
    feedFetcher: webFeedFetcher,
    saveBackup,
    saveFile,
  };
}
