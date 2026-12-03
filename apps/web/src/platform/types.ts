/**
 * What the app needs from the machine it runs on, and nothing more.
 *
 * Stream ships one UI and one set of domain rules; Web and Desktop differ only
 * in where secrets live and how the database reaches disk. Those two things are
 * the entire platform surface — keeping it this small is what stops the desktop
 * build from growing a second implementation of the product.
 *
 * Deliberately not here: window management, tray menus and global shortcuts.
 * Those are shell concerns with no product meaning, so they live in Rust and in
 * the shell config rather than behind a TypeScript interface nobody varies.
 */
import type { SqlDriver } from '@stream/db';
import type { SecretVault } from '@stream/identity';

export type PlatformKind = 'web' | 'desktop';

/**
 * How a platform turns the in-memory database into durable bytes.
 *
 * The browser reloads a snapshot from IndexedDB and writes the whole file back;
 * a native driver owns a real file and its own durability, so `persist` is a
 * no-op there. Both are valid as long as the caller never assumes either.
 */
export interface DatabaseBackend {
  /** Where the data actually is. Shown in the sync surface and in backups. */
  describe(): string;
  /** Opens the database, reusing whatever is already stored. */
  open(): Promise<SqlDriver>;
  /** Makes the current state durable. Must be safe to call after every write. */
  persist(driver: SqlDriver): Promise<void>;
}

export interface AppPlatform {
  readonly kind: PlatformKind;
  /** Human-readable name of the runtime, used in diagnostics. */
  readonly label: string;
  /** Where long-lived device secrets go on this platform. */
  createVault(): Promise<SecretVault>;
  readonly database: DatabaseBackend;
  /**
   * Writes a copy of the database bytes wherever the user says.
   *
   * Returns the destination for display, or `null` when the user cancelled —
   * which is not an error and must not be reported as one.
   */
  saveBackup(bytes: Uint8Array, suggestedName: string): Promise<string | null>;
}
