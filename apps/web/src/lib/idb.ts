/**
 * Minimal IndexedDB stores for the web build.
 *
 * Two kinds of data live here and they are deliberately separated:
 *
 *  - `snapshots` — the SQLite image of the user's data. Plaintext by design: the
 *    encryption that matters is on the wire (the relay never sees an op), and a
 *    local database that had to be decrypted on every boot would only add a
 *    failure mode. What protects it is the device, not a password.
 *  - `vault` — *ciphertext* of device secrets, plus `keys`, which holds the
 *    non-extractable AES-GCM key that wraps them. Never plaintext, never an
 *    exportable copy of the wrapping key (see
 *    `packages/identity/src/vault-crypto.ts`).
 *
 * Version 1 had only `snapshots`; the upgrade adds the two vault stores without
 * touching existing data.
 */

const DB_NAME = 'stream';
const DB_VERSION = 3;
const SNAPSHOTS = 'snapshots';
export const VAULT_ENTRIES = 'vault';
export const VAULT_KEYS = 'keys';
/**
 * Attachment bytes, keyed by the id stored in the database row.
 *
 * Separate from `snapshots` because they have a different lifetime: a snapshot
 * is replaced wholesale on every write, attachments are written once and read
 * many times.
 */
export const ATTACHMENTS = 'attachments';
const DB_KEY = 'main';

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS);
      if (!db.objectStoreNames.contains(VAULT_ENTRIES)) db.createObjectStore(VAULT_ENTRIES);
      if (!db.objectStoreNames.contains(VAULT_KEYS)) db.createObjectStore(VAULT_KEYS);
      if (!db.objectStoreNames.contains(ATTACHMENTS)) db.createObjectStore(ATTACHMENTS);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
  });
}

export async function loadSnapshot(): Promise<Uint8Array | null> {
  const db = await openDb();
  try {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const transaction = db.transaction(SNAPSHOTS, 'readonly');
      const snapshots = transaction.objectStore(SNAPSHOTS);
      const request = snapshots.get(DB_KEY);
      request.onsuccess = () => {
        const value: unknown = request.result;
        if (value === undefined) {
          // IndexedDB also returns undefined for an existing undefined value.
          const key = snapshots.getKey(DB_KEY);
          key.onsuccess = () => {
            if (key.result === undefined) resolve(null);
            else reject(new Error('本地数据库快照格式无效'));
          };
          key.onerror = () => reject(key.error ?? new Error('indexedDB read failed'));
        } else if (value instanceof Uint8Array && value.length > 0) resolve(value);
        else reject(new Error('本地数据库快照格式无效'));
      };
      request.onerror = () => reject(request.error ?? new Error('indexedDB read failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('indexedDB read aborted'));
    });
  } finally {
    db.close();
  }
}

export async function saveSnapshot(bytes: Uint8Array): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(SNAPSHOTS, 'readwrite');
      transaction.objectStore(SNAPSHOTS).put(bytes, DB_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('indexedDB write failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('indexedDB write aborted'));
    });
  } finally {
    db.close();
  }
}

export async function clearSnapshot(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(SNAPSHOTS, 'readwrite');
      transaction.objectStore(SNAPSHOTS).delete(DB_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('indexedDB delete failed'));
    });
  } finally {
    db.close();
  }
}

/** Reads one value out of an arbitrary store; used by the vault adapters. */
export async function idbGet<T>(store: string, key: string): Promise<T | null> {
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const request = db.transaction(store, 'readonly').objectStore(store).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('indexedDB read failed'));
    });
  } finally {
    db.close();
  }
}

export async function idbPut(store: string, key: string, value: unknown): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite');
      transaction.objectStore(store).put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('indexedDB write failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('indexedDB write aborted'));
    });
  } finally {
    db.close();
  }
}

export async function idbDelete(store: string, key: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(store, 'readwrite');
      transaction.objectStore(store).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('indexedDB delete failed'));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('indexedDB delete aborted'));
    });
  } finally {
    db.close();
  }
}
