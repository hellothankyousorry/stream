/**
 * Where long-lived secrets live on a device.
 *
 * Deliberately an interface with no crypto: the *storage* of a device key and
 * the *use* of it are separate concerns, and different platforms must be able to
 * provide different back-ends (OS keychain on desktop, IndexedDB/localStorage on
 * the web, an in-memory double in tests).
 *
 * Security note (see docs/SECURITY.md §5): the web back-end stores the device
 * secret key unencrypted at rest because a browser has no keychain we can use
 * without a user gesture. Desktop should use the OS keychain. This is a known,
 * documented gap rather than an oversight.
 */
export interface SecretVault {
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export class MemoryVault implements SecretVault {
  private readonly values = new Map<string, string>();

  async load(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async save(key: string, value: string): Promise<void> {
    // Matches the real backends: an empty secret is refused rather than stored.
    // A double that is more permissive than the thing it stands in for hides
    // bugs in tests that use it.
    if (value.length === 0) throw new Error('refusing to store an empty secret');
    this.values.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Browser back-end. Accepts an injected storage so it can be tested in node. */
export class WebStorageVault implements SecretVault {
  constructor(
    private readonly storage: StorageLike,
    private readonly prefix = 'stream.vault.',
  ) {}

  async load(key: string): Promise<string | null> {
    return this.storage.getItem(this.prefix + key);
  }

  async save(key: string, value: string): Promise<void> {
    this.storage.setItem(this.prefix + key, value);
  }

  async remove(key: string): Promise<void> {
    this.storage.removeItem(this.prefix + key);
  }
}
