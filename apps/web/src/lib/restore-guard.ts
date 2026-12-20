/**
 * The safety net under "restore".
 *
 * A restore replaces the live database. If the replacement turns out to be
 * unopenable — a truncated write, a file that passed validation but not this
 * machine — the app must come back with the data it had a moment ago, not with
 * an empty screen. That requires a copy that survives a reload, so it lives in
 * IndexedDB rather than in memory.
 *
 * Both builds have IndexedDB (the desktop app is a WebView), and this copy is
 * transient: it is deleted as soon as a boot succeeds.
 */
import { idbDelete, idbGet, idbPut } from './idb';

/** Reuses the snapshot store; these are just two more keys in it. */
const STORE = 'snapshots';
const GUARD_KEY = 'restore-guard';
const MARKER_KEY = 'restore-pending';

export interface RestoreGuard {
  /** Database bytes as they were immediately before the restore. */
  database: Uint8Array;
  at: number;
}

export interface RestoreMarker {
  at: number;
}

/**
 * Once a restore has decided to write, nothing else may write.
 *
 * The app persists after every local write and after every sync tick (every five
 * seconds). Any of those landing between "the new database is on disk" and "the
 * page reloads" would put the old in-memory database back and silently undo the
 * restore. This flag closes that window; it is per page load, so the reload
 * clears it.
 */
let frozen = false;
let pendingPersistence = Promise.resolve();

export function persistUnlessFrozen(save: () => Promise<void>): Promise<void> {
  if (frozen) return Promise.resolve();
  const write = pendingPersistence.then(save);
  // A failed write is reported to its caller, but must not poison later writes.
  pendingPersistence = write.catch(() => {});
  return write;
}

export async function freezePersistence(): Promise<void> {
  frozen = true;
  await pendingPersistence;
}

export function unfreezePersistence(): void {
  frozen = false;
}

export function persistenceFrozen(): boolean {
  return frozen;
}

export interface GuardStore {
  /** Blocks every later write to the stored database. */
  freeze(): void | Promise<void>;
  /** Releases the block; used when the restore fails before writing. */
  unfreeze(): void;
  save(guard: RestoreGuard): Promise<void>;
  load(): Promise<RestoreGuard | null>;
  clear(): Promise<void>;
  markPending(): Promise<void>;
  isPending(): Promise<boolean>;
  clearPending(): Promise<void>;
}

export const indexedDbGuard: GuardStore = {
  freeze: freezePersistence,
  unfreeze: unfreezePersistence,
  async save(guard) {
    await idbPut(STORE, GUARD_KEY, guard);
  },
  async load() {
    const value = await idbGet<RestoreGuard>(STORE, GUARD_KEY);
    return value && value.database instanceof Uint8Array ? value : null;
  },
  async clear() {
    await idbDelete(STORE, GUARD_KEY);
  },
  async markPending() {
    await idbPut(STORE, MARKER_KEY, { at: Date.now() } satisfies RestoreMarker);
  },
  async isPending() {
    return (await idbGet<RestoreMarker>(STORE, MARKER_KEY)) !== null;
  },
  async clearPending() {
    await idbDelete(STORE, MARKER_KEY);
  },
};
