import { describe, expect, it } from 'vitest';
import {
  EncryptedVault,
  VaultError,
  type CipherStore,
  type WrappingKeyStore,
} from './vault-crypto.js';

class MemoryCiphers implements CipherStore {
  readonly entries = new Map<string, Uint8Array>();

  async get(key: string): Promise<Uint8Array | null> {
    return this.entries.get(key) ?? null;
  }

  async put(key: string, value: Uint8Array): Promise<void> {
    this.entries.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

class MemoryKeys implements WrappingKeyStore {
  key: CryptoKey | null = null;

  async load(): Promise<CryptoKey | null> {
    return this.key;
  }

  async save(key: CryptoKey): Promise<void> {
    this.key = key;
  }
}

function makeVault(options: { ciphers?: MemoryCiphers; keys?: MemoryKeys } = {}) {
  const ciphers = options.ciphers ?? new MemoryCiphers();
  const keys = options.keys ?? new MemoryKeys();
  return { vault: new EncryptedVault({ ciphers, keys }), ciphers, keys };
}

const SECRET = 'this-is-a-device-secret-key-32bytes';

describe('EncryptedVault', () => {
  it('round-trips a value', async () => {
    const { vault } = makeVault();
    await vault.save('identity.device', SECRET);
    await expect(vault.load('identity.device')).resolves.toBe(SECRET);
  });

  it('returns null for a missing entry instead of throwing', async () => {
    const { vault } = makeVault();
    await expect(vault.load('nope')).resolves.toBeNull();
  });

  it('never writes the plaintext to storage', async () => {
    const { vault, ciphers } = makeVault();
    await vault.save('identity.device', SECRET);

    const stored = ciphers.entries.get('identity.device');
    expect(stored).toBeInstanceOf(Uint8Array);
    const asText = new TextDecoder('utf-8', { fatal: false }).decode(stored);
    expect(asText).not.toContain('device-secret');
    expect(Buffer.from(stored!).includes(Buffer.from(SECRET, 'utf8'))).toBe(false);
  });

  it('creates the wrapping key as non-extractable', async () => {
    const { vault, keys } = makeVault();
    await vault.save('identity.device', SECRET);

    const key = keys.key;
    expect(key).not.toBeNull();
    expect(key!.extractable).toBe(false);
    expect(key!.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    // A non-extractable key must refuse to surrender its bytes.
    await expect(crypto.subtle.exportKey('raw', key!)).rejects.toThrow();
  });

  it('uses a fresh nonce per write, so equal values differ on disk', async () => {
    const { vault, ciphers } = makeVault();
    await vault.save('a', SECRET);
    const first = Uint8Array.from(ciphers.entries.get('a')!);
    await vault.save('a', SECRET);
    const second = ciphers.entries.get('a')!;
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
    await expect(vault.load('a')).resolves.toBe(SECRET);
  });

  it('fails when the entry is read by a different wrapping key', async () => {
    const ciphers = new MemoryCiphers();
    const writer = makeVault({ ciphers, keys: new MemoryKeys() });
    await writer.vault.save('identity.device', SECRET);

    // A second profile: same ciphertext, new wrapping key.
    const reader = makeVault({ ciphers, keys: new MemoryKeys() });
    await expect(reader.vault.load('identity.device')).rejects.toMatchObject({
      code: 'decrypt-failed',
    });
  });

  it('rejects an entry copied under another key name (AAD binding)', async () => {
    const { vault, ciphers } = makeVault();
    await vault.save('identity.state', SECRET);
    ciphers.entries.set('identity.device', Uint8Array.from(ciphers.entries.get('identity.state')!));

    await expect(vault.load('identity.device')).rejects.toMatchObject({ code: 'decrypt-failed' });
  });

  it('rejects tampered ciphertext', async () => {
    const { vault, ciphers } = makeVault();
    await vault.save('a', SECRET);
    const stored = ciphers.entries.get('a')!;
    const last = stored.byteLength - 1;
    stored.set([(stored[last] ?? 0) ^ 0xff], last);

    await expect(vault.load('a')).rejects.toBeInstanceOf(VaultError);
  });

  it('does not leak via a truncated entry', async () => {
    const { vault, ciphers } = makeVault();
    await vault.save('a', SECRET);
    ciphers.entries.set('a', new Uint8Array([1, 2, 3]));
    await expect(vault.load('a')).rejects.toMatchObject({ code: 'bad-format' });
  });

  it('removes an entry', async () => {
    const { vault } = makeVault();
    await vault.save('a', SECRET);
    await vault.remove('a');
    await expect(vault.load('a')).resolves.toBeNull();
  });

  it('refuses to construct without WebCrypto', () => {
    const original = globalThis.crypto;
    // Simulate an environment without WebCrypto (insecure context, old engine).
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      expect(
        () => new EncryptedVault({ ciphers: new MemoryCiphers(), keys: new MemoryKeys() }),
      ).toThrow(VaultError);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: original, configurable: true });
    }
  });
});
