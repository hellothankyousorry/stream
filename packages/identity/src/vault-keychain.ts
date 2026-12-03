/**
 * Desktop key storage, behind the same `SecretVault` port as the web vault.
 *
 * The browser has to make do with a wrapping key it cannot export (ADR-0016).
 * A desktop OS can do better: it holds a key the process never sees, scoped to
 * the logged-in user, so a copied data directory is useless on another machine
 * or under another account. That is the whole reason a desktop build exists, so
 * this file is where the difference is defined.
 *
 * What this deliberately is NOT:
 *
 *  - It is not protection against code running as the same user. Anything that
 *    can call the port can read the secret. `CRYPTPROTECT_LOCAL_MACHINE` is not
 *    used precisely so that *another user account* cannot, but malware in your
 *    own session still can. See docs/SECURITY.md §5.2.
 *  - It is not a place to put the recovery phrase. The phrase is never stored,
 *    on any platform, by any backend.
 */
import type { SecretVault } from './vault.js';

/**
 * The three operations a desktop key store must offer.
 *
 * Implemented in Rust (DPAPI on Windows) and reached from JavaScript through a
 * single IPC boundary. Kept at three methods so that the surface an attacker
 * would have to reach through the IPC layer is as small as the surface this
 * module already exposes.
 */
export interface KeychainPort {
  /**
   * Returns the stored secret, or `null` when this name was never written.
   *
   * Implementations MUST distinguish "absent" from "could not read": absent
   * returns `null`, everything else throws. Collapsing the two would make the
   * app mint a brand-new device identity on a transient keychain failure, which
   * looks to the user like their device quietly lost its history.
   */
  get(name: string): Promise<string | null>;
  set(name: string, secret: string): Promise<void>;
  delete(name: string): Promise<void>;
}

export type KeychainErrorCode = 'unavailable' | 'denied' | 'corrupt' | 'foreign-profile' | 'io';

/**
 * A key store failure the user has to be told about.
 *
 * Carries a code rather than a message so the UI can offer the right next step
 * (`foreign-profile` means "this data came from another machine or user" and
 * must never be presented as "sign in again"). Never carries the secret.
 */
export class KeychainError extends Error {
  constructor(
    readonly code: KeychainErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'KeychainError';
  }
}

export interface KeychainVaultOptions {
  port: KeychainPort;
  /** Prefix applied to every name, so one OS store can host several profiles. */
  namespace?: string;
}

/**
 * `SecretVault` over an OS key store.
 *
 * Names are namespaced because the port is a single flat keyspace per user.
 * Values are the same JSON strings the sync client writes, so nothing here
 * knows or cares what a device identity looks like.
 */
export class KeychainVault implements SecretVault {
  private readonly port: KeychainPort;
  private readonly prefix: string;

  constructor(options: KeychainVaultOptions) {
    this.port = options.port;
    this.prefix = options.namespace ? `${options.namespace}.` : '';
  }

  async load(key: string): Promise<string | null> {
    return this.port.get(this.prefix + key);
  }

  async save(key: string, value: string): Promise<void> {
    // Empty values are refused rather than written: a zero-length secret is
    // always a bug upstream, and on Windows an empty blob is indistinguishable
    // from "not set" on the way back out.
    if (value.length === 0) {
      throw new KeychainError('corrupt', 'refusing to store an empty secret');
    }
    await this.port.set(this.prefix + key, value);
  }

  async remove(key: string): Promise<void> {
    await this.port.delete(this.prefix + key);
  }
}

/**
 * In-memory `KeychainPort` for tests and for the "no OS key store" case.
 *
 * Never used as a production fallback: the desktop runtime refuses to boot
 * without a real port rather than silently keeping keys in the heap, which
 * would look identical to the user and be a different product.
 */
export class MemoryKeychainPort implements KeychainPort {
  private readonly values = new Map<string, string>();

  async get(name: string): Promise<string | null> {
    return this.values.get(name) ?? null;
  }

  async set(name: string, secret: string): Promise<void> {
    this.values.set(name, secret);
  }

  async delete(name: string): Promise<void> {
    this.values.delete(name);
  }

  /** Test-only inspection point; a real port never exposes its contents. */
  entries(): Map<string, string> {
    return new Map(this.values);
  }
}
