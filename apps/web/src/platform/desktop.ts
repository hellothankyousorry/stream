/**
 * Desktop implementation of the platform surface.
 *
 * Everything native goes through five Tauri commands. That is the whole Rust
 * surface: file read, atomic file write, keychain get/set/delete, and a save
 * dialog. No domain logic lives in Rust, so the Web and Desktop builds cannot
 * drift apart in behaviour — only in where bytes end up.
 *
 * The `database` backend here is the interim one: the same WASM SQLite the
 * browser uses, made durable by writing a whole-file snapshot through
 * `db_save`, which the Rust side writes to a temporary file and renames over
 * the real one so a crash mid-write cannot leave half a database. ADR-0019
 * records why this is the starting point and what replaces it (native
 * `rusqlite` behind the same `DatabaseBackend`), which is a one-file change
 * precisely because this interface exists.
 */
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { invoke } from '@tauri-apps/api/core';
import { createSqlJsDriver } from '@stream/db/driver/sqljs';
import type { SqlDriver } from '@stream/db';
import { KeychainError, KeychainVault, type KeychainPort } from '@stream/identity';
import { FeedFetchError, type FeedFetcher, type FetchedFeed } from './types';
import type { AppPlatform, AttachmentStore, DatabaseBackend } from './types';
import { decodeFeedBytes } from './feed-fetch';

/** Shape of the errors the Rust commands return. Never carries a secret. */
interface CommandError {
  code?: string;
  message?: string;
}

function asKeychainError(error: unknown): KeychainError {
  const detail = error as CommandError | null;
  const code = detail?.code;
  const known =
    code === 'unavailable' ||
    code === 'denied' ||
    code === 'corrupt' ||
    code === 'foreign-profile' ||
    code === 'io';
  return new KeychainError(known ? code : 'unavailable', detail?.message ?? '系统钥匙串不可用', {
    cause: error,
  });
}

/**
 * The OS key store, reached over IPC.
 *
 * Every failure is mapped to a typed error rather than swallowed: a keychain
 * that silently reports "no secret" would make the app mint a new device
 * identity and look to the user like their history vanished.
 */
const keychainPort: KeychainPort = {
  async get(name: string): Promise<string | null> {
    try {
      return await invoke<string | null>('keychain_get', { name });
    } catch (error) {
      throw asKeychainError(error);
    }
  },
  async set(name: string, secret: string): Promise<void> {
    try {
      await invoke('keychain_set', { name, secret });
    } catch (error) {
      throw asKeychainError(error);
    }
  },
  async delete(name: string): Promise<void> {
    try {
      await invoke('keychain_delete', { name });
    } catch (error) {
      throw asKeychainError(error);
    }
  },
};

/** Data directory, resolved by Rust once and cached for display. */
let dataDir: string | null = null;
async function resolveDataDir(): Promise<string> {
  if (dataDir === null) dataDir = await invoke<string>('data_dir');
  return dataDir;
}

/**
 * Base64, because the Rust side takes base64 and not a JSON array of numbers.
 *
 * A 4 MB database becomes a ~21 MB JSON array — megabytes of text to parse on
 * every save — while base64 costs 33%. Chunked because
 * `String.fromCharCode(...bytes)` overflows the argument limit somewhere around
 * 100k entries, which is smaller than a real database.
 */
function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Raw response shape returned by the Rust `fetch_feed` command. */
interface FeedResponse {
  body: string;
  status: number;
  content_type?: string | null;
  final_url: string;
  etag: string | null;
  last_modified: number | null;
}

/**
 * Desktop feed fetcher: the Rust command is not subject to CORS and enforces
 * the SSRF / size / timeout / redirect limits in a trusted boundary.
 */
const desktopFeedFetcher: FeedFetcher = {
  capabilities: { corsBypass: true, sizeLimit: 8 * 1024 * 1024 },

  async fetch(rawUrl: string): Promise<FetchedFeed> {
    let response: FeedResponse;
    try {
      response = await invoke<FeedResponse>('fetch_feed', { url: rawUrl });
    } catch (error) {
      const commandError = error as CommandError;
      throw new FeedFetchError(
        commandError.message ?? '抓取失败',
        (commandError.code as FeedFetchError['reason']) ?? 'network',
      );
    }
    const body = decodeFeedBytes(fromBase64(response.body), response.content_type);
    return {
      body,
      status: response.status,
      finalUrl: response.final_url || rawUrl,
      etag: response.etag,
      lastModified: response.last_modified,
    };
  },
};

const database: DatabaseBackend = {
  async acquire(): Promise<() => void> {
    // The Tauri single-instance plugin already owns this database's process.
    return () => {};
  },

  describe(): string {
    return dataDir === null ? '本地数据目录' : dataDir;
  },

  async open(): Promise<SqlDriver> {
    const stored = await invoke<string | null>('db_load');
    const data = stored ? fromBase64(stored) : undefined;
    return database.scratch(data);
  },

  async persist(driver: SqlDriver): Promise<void> {
    const bytes = driver.export?.();
    if (bytes) await invoke('db_save', { data: toBase64(bytes) });
  },

  async scratch(bytes?: Uint8Array): Promise<SqlDriver> {
    return createSqlJsDriver({ data: bytes, locateFile: () => wasmUrl });
  },

  async replace(bytes: Uint8Array): Promise<void> {
    // `db_save` writes a temp file, flushes and renames, so a failure here
    // leaves the previous database intact rather than a half-written one.
    await invoke('db_save', { data: toBase64(bytes) });
  },
};

/**
 * Attachment bytes under `<data dir>/attachments`, rendered through an object URL.
 *
 * The bytes cross IPC as base64 because that is the contract the database path
 * already uses; a 2 MB photo becomes ~2.7 MB of text, which is acceptable for an
 * insert that happens once. Streaming a file handle over IPC would need a second
 * protocol for one feature (and is what the native SQLite driver will make
 * unnecessary — ADR-0019).
 */
const attachments: AttachmentStore = {
  describe: () => '应用数据目录（attachments/）',

  async put({ id, bytes }): Promise<void> {
    await invoke('attachment_save', { id, data: toBase64(bytes) });
  },

  async bytes(id: string): Promise<Uint8Array | null> {
    const stored = await invoke<string | null>('attachment_read', { id });
    return stored ? fromBase64(stored) : null;
  },

  async url(id: string): Promise<string | null> {
    const bytes = await attachments.bytes(id);
    if (!bytes) return null;
    return URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
  },

  async remove(id: string): Promise<void> {
    await invoke('attachment_delete', { id });
  },

  release(url: string): void {
    URL.revokeObjectURL(url);
  },
};

export function createDesktopPlatform(): AppPlatform {
  return {
    kind: 'desktop',
    label: '桌面',
    createVault: async () => new KeychainVault({ port: keychainPort, namespace: 'stream.desktop' }),
    database,
    attachments,
    feedFetcher: desktopFeedFetcher,
    /**
     * Native save dialog, so the user picks a real path. `null` means the
     * dialog was dismissed, which the caller must not report as a failure.
     */
    saveBackup: async (bytes: Uint8Array, suggestedName: string) => {
      await resolveDataDir();
      return invoke<string | null>('save_backup', {
        suggestedName,
        data: toBase64(bytes),
      });
    },
    saveFile: async (bytes: Uint8Array, suggestedName: string, mime: string) => {
      await resolveDataDir();
      // The dialog needs an extension, not a MIME type; both come from the one
      // call site that knows what is being exported.
      const extension = mime === 'text/markdown' ? 'md' : (suggestedName.split('.').pop() ?? 'txt');
      const filterName = mime === 'text/markdown' ? 'Markdown 文档' : '文件';
      return invoke<string | null>('save_file', {
        suggestedName,
        data: toBase64(bytes),
        extension,
        filterName,
      });
    },
  };
}
