/**
 * Minimal IndexedDB key/value store for the SQLite snapshot.
 *
 * The browser build keeps the whole database in memory (sql.js) and persists a
 * snapshot after each committed change. It is deliberately small: when OPFS or
 * a sync endpoint lands, this file is replaced, not rewritten (see ROADMAP).
 */

const DB_NAME = 'stream';
const STORE = 'snapshots';
const DB_KEY = 'main';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
  });
}

export async function loadSnapshot(): Promise<Uint8Array | null> {
  const db = await open();
  try {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(DB_KEY);
      request.onsuccess = () => {
        const value: unknown = request.result;
        resolve(value instanceof Uint8Array ? value : null);
      };
      request.onerror = () => reject(request.error ?? new Error('indexedDB read failed'));
    });
  } finally {
    db.close();
  }
}

export async function saveSnapshot(bytes: Uint8Array): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(bytes, DB_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('indexedDB write failed'));
    });
  } finally {
    db.close();
  }
}

export async function clearSnapshot(): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).delete(DB_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('indexedDB delete failed'));
    });
  } finally {
    db.close();
  }
}
