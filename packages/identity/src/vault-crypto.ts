/**
 * A vault whose contents are encrypted at rest by a key the page cannot export.
 *
 * Why this exists (docs/SECURITY.md §5, ADR-0016): the browser has no OS
 * keychain we can reach without a user gesture, so the honest choice is between
 * storing device secrets in the clear or wrapping them. This wraps them.
 *
 * What it actually buys, stated narrowly so nobody over-reads it:
 *
 *  - **No secret is ever a string in storage.** The device secret key and the
 *    space-key ring are AES-GCM ciphertext; nothing that reads web storage
 *    (a bookmarklet, an extension with storage permission, a support dump of
 *    `localStorage`, a crash report that serialises state) obtains usable key
 *    material.
 *  - **The wrapping key cannot leave.** It is generated with
 *    `extractable: false`, so even code running in the origin cannot read its
 *    bytes — it can only ask the browser to decrypt.
 *
 * What it does not buy: a script running in the origin can still call
 * `load()`. Non-extractable means "cannot exfiltrate the key", not "cannot use
 * it". XSS is a full compromise of the session either way, and a copied browser
 * profile carries the wrapped key with it. This is strictly weaker than an OS
 * keychain, and no UI in this product claims otherwise.
 *
 * The storage ports are injected so the same code can be exercised in node with
 * the real WebCrypto implementation and an in-memory backing store.
 */
import type { SecretVault } from './vault.js';

export interface CipherStore {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, value: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface WrappingKeyStore {
  load(): Promise<CryptoKey | null>;
  save(key: CryptoKey): Promise<void>;
}

export type VaultErrorCode = 'no-webcrypto' | 'bad-format' | 'decrypt-failed';

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

const VERSION = 1;
const IV_BYTES = 12;
const HEADER_BYTES = 1 + IV_BYTES;
const AAD_PREFIX = 'stream/vault/1|';

/**
 * The key name is bound as associated data.
 *
 * Without it, an attacker who can write to storage could move the ciphertext of
 * one entry into another (for example copy a grant blob over the device entry)
 * and have it decrypt successfully. Cheap to add, removes a whole class of
 * confusion attacks.
 */
/** Copies into a plain `ArrayBuffer`-backed view: WebCrypto rejects the generic kind. */
function bytes(value: ArrayLike<number>): Uint8Array<ArrayBuffer> {
  return new Uint8Array(value);
}

function aadFor(name: string): Uint8Array<ArrayBuffer> {
  return bytes(new TextEncoder().encode(AAD_PREFIX + name));
}

export interface EncryptedVaultOptions {
  ciphers: CipherStore;
  keys: WrappingKeyStore;
  /** Injectable for tests; defaults to the global WebCrypto implementation. */
  subtle?: SubtleCrypto;
  /** Injectable for tests; must return cryptographically random bytes. */
  randomBytes?: (length: number) => Uint8Array;
}

export class EncryptedVault implements SecretVault {
  private readonly ciphers: CipherStore;
  private readonly keys: WrappingKeyStore;
  private readonly subtle: SubtleCrypto;
  private readonly randomBytes: (length: number) => Uint8Array;
  private pending: Promise<CryptoKey> | null = null;

  constructor(options: EncryptedVaultOptions) {
    const subtle = options.subtle ?? globalThis.crypto?.subtle;
    if (!subtle) {
      throw new VaultError(
        'no-webcrypto',
        'this browser does not expose WebCrypto, so secret keys cannot be stored safely',
      );
    }
    this.ciphers = options.ciphers;
    this.keys = options.keys;
    this.subtle = subtle;
    this.randomBytes =
      options.randomBytes ??
      ((length) => globalThis.crypto.getRandomValues(new Uint8Array(length)));
  }

  async load(key: string): Promise<string | null> {
    const stored = await this.ciphers.get(key);
    if (!stored) return null;

    const wrappingKey = await this.wrappingKey();
    if (stored.byteLength <= HEADER_BYTES) {
      throw new VaultError('bad-format', `vault entry "${key}" is truncated`);
    }
    if (stored[0] !== VERSION) {
      throw new VaultError('bad-format', `vault entry "${key}" has an unknown version`);
    }
    const iv = bytes(stored.subarray(1, HEADER_BYTES));
    const ciphertext = bytes(stored.subarray(HEADER_BYTES));

    let plaintext: ArrayBuffer;
    try {
      plaintext = await this.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: aadFor(key) },
        wrappingKey,
        ciphertext,
      );
    } catch {
      // Wrong key, wrong name, or tampered bytes. The three are indistinguishable
      // to the caller by design: telling them apart would be an oracle.
      throw new VaultError(
        'decrypt-failed',
        `vault entry "${key}" could not be decrypted (wrong wrapping key or tampered data)`,
      );
    }
    return new TextDecoder().decode(plaintext);
  }

  async save(key: string, value: string): Promise<void> {
    // Same rule as the desktop vault: an empty secret is always a bug upstream,
    // and letting one in means every backend disagrees about what "absent" looks
    // like. Caught by the cross-backend contract suite.
    if (value.length === 0) {
      throw new VaultError('bad-format', 'refusing to store an empty secret');
    }
    const wrappingKey = await this.wrappingKey();
    const iv = bytes(this.randomBytes(IV_BYTES));
    const ciphertext = await this.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aadFor(key) },
      wrappingKey,
      bytes(new TextEncoder().encode(value)),
    );
    const out = new Uint8Array(HEADER_BYTES + ciphertext.byteLength);
    out[0] = VERSION;
    out.set(iv, 1);
    out.set(new Uint8Array(ciphertext), HEADER_BYTES);
    await this.ciphers.put(key, out);
  }

  async remove(key: string): Promise<void> {
    await this.ciphers.delete(key);
  }

  /**
   * Loads or creates the wrapping key.
   *
   * Memoised because two concurrent `load()` calls at boot would otherwise race
   * to create two different keys, and the entry written by one would be
   * unreadable by the other.
   */
  private wrappingKey(): Promise<CryptoKey> {
    this.pending ??= this.loadOrCreateKey();
    return this.pending;
  }

  private async loadOrCreateKey(): Promise<CryptoKey> {
    const existing = await this.keys.load();
    if (existing) return existing;

    const created = await this.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await this.keys.save(created);
    return created;
  }
}
