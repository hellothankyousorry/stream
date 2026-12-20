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
  /** Holds exclusive ownership of the live database for the document's lifetime. */
  acquire(onWaiting: (waiting: boolean) => void): Promise<() => void>;
  /** Opens the database, reusing whatever is already stored. */
  open(): Promise<SqlDriver>;
  /** Makes the current state durable. Must be safe to call after every write. */
  persist(driver: SqlDriver): Promise<void>;
  /**
   * Opens a *detached* database over the given bytes (or an empty one).
   *
   * Never reads or writes the stored database. Backup uses it twice: to inspect
   * a file the user picked without trusting it, and to attach blobs to a copy of
   * the live database without touching the live one.
   */
  scratch(bytes?: Uint8Array): Promise<SqlDriver>;
  /**
   * Overwrites the stored database with these bytes.
   *
   * This is the only operation that can lose data, so it must be atomic where
   * the platform allows it — the desktop writes to a temp file and renames.
   */
  replace(bytes: Uint8Array): Promise<void>;
}

export interface AttachmentRef {
  id: string;
  name: string;
  mime: string;
  bytes: number;
}

/**
 * Where attachment bytes live on this platform.
 *
 * The database stores *metadata* only (name, mime, size, hash, blob key), which
 * is what syncs. Bytes are the platform's business: IndexedDB in the browser, a
 * file under the app data directory on the desktop. Keeping that split means a
 * note's Markdown is identical in both builds and neither grows a second copy of
 * the attachment model.
 *
 * `url` returns something an `<img>` can use, or `null` when this device does not
 * have the bytes — a synced reference without bytes is a real state (the other
 * device uploaded the metadata first), and the UI must say so rather than show a
 * broken image with no explanation.
 */
export interface AttachmentStore {
  /** Where the bytes actually are, for diagnostics. */
  describe(): string;
  put(input: { id: string; bytes: Uint8Array }): Promise<void>;
  bytes(id: string): Promise<Uint8Array | null>;
  url(id: string): Promise<string | null>;
  remove(id: string): Promise<void>;
  /** Frees an object URL returned by `url`. No-op where URLs are not created. */
  release(url: string): void;
}

export interface AppPlatform {
  readonly kind: PlatformKind;
  /** Human-readable name of the runtime, used in diagnostics. */
  readonly label: string;
  /** Where long-lived device secrets go on this platform. */
  createVault(): Promise<SecretVault>;
  readonly database: DatabaseBackend;
  readonly attachments: AttachmentStore;
  /** How the app fetches external feed URLs (RSS/Atom/JSON Feed). */
  readonly feedFetcher: FeedFetcher;
  /**
   * Writes a copy of the database bytes wherever the user says.
   *
   * Returns the destination for display, or `null` when the user cancelled —
   * which is not an error and must not be reported as one.
   */
  saveBackup(bytes: Uint8Array, suggestedName: string): Promise<string | null>;
  /**
   * Saves an arbitrary file (an exported note, for example).
   *
   * Same contract as `saveBackup`: a cancelled dialog is `null`, not a failure.
   */
  saveFile(bytes: Uint8Array, suggestedName: string, mime: string): Promise<string | null>;
}

/** The result of fetching a feed URL, plus the HTTP validators for caching. */
export interface FetchedFeed {
  body: string;
  status: number;
  /** Final URL after redirects, used to record the canonical location. */
  finalUrl: string | null;
  etag: string | null;
  lastModified: number | null;
}

/** A classified failure from the fetcher, surfaced honestly in the UI. */
export class FeedFetchError extends Error {
  constructor(
    message: string,
    readonly reason:
      | 'cors'
      | 'timeout'
      | 'http'
      | 'network'
      | 'tls'
      | 'invalid-url'
      | 'blocked-url'
      | 'too-large'
      | 'not-feed',
  ) {
    super(message);
    this.name = 'FeedFetchError';
  }
}

/**
 * How a platform fetches external feed URLs.
 *
 * The two implementations differ in one important way: the desktop build goes
 * through a Rust command and is not subject to the browser's CORS rules, while
 * the web build uses `fetch()` and therefore *is*. The web build reports that
 * limitation honestly instead of routing the user's feed URLs through an
 * unauthorised third-party proxy (ADR-0026).
 */
export interface FeedFetcher {
  readonly capabilities: { corsBypass: boolean; sizeLimit: number };
  fetch(url: string): Promise<FetchedFeed>;
}
