/**
 * One suite, every `SecretVault` implementation.
 *
 * The point is not that each backend works in isolation — it is that the sync
 * client cannot tell them apart. `SyncClient` is handed a `SecretVault` and
 * never asks which platform it is on, so any behavioural difference between the
 * web vault, the desktop keychain and the in-memory double is a bug that only
 * shows up on one platform, in production.
 *
 * Kept separate from the per-backend suites on purpose: those test the specific
 * mechanism (AEAD, keychain errors), this one tests the contract they share.
 */
import { describe, expect, it } from 'vitest';
import { EncryptedVault } from './vault-crypto.js';
import { KeychainVault, MemoryKeychainPort } from './vault-keychain.js';
import { MemoryVault, type SecretVault } from './vault.js';

/** In-memory ports for the web vault; the IndexedDB ones live in the app. */
function memoryPorts(): {
  ciphers: Map<string, Uint8Array>;
  keys: Map<string, CryptoKey>;
  vault: () => EncryptedVault;
} {
  const ciphers = new Map<string, Uint8Array>();
  const keys = new Map<string, CryptoKey>();
  return {
    ciphers,
    keys,
    vault: () =>
      new EncryptedVault({
        ciphers: {
          get: async (key) => ciphers.get(key) ?? null,
          put: async (key, value) => {
            ciphers.set(key, value);
          },
          delete: async (key) => {
            ciphers.delete(key);
          },
        },
        keys: {
          load: async () => keys.get('wrapping') ?? null,
          save: async (key) => {
            keys.set('wrapping', key);
          },
        },
      }),
  };
}

const DEVICE = JSON.stringify({
  id: 'dev-0123456789abcdef',
  name: 'Windows · Stream',
  platform: 'desktop',
  secretKey: 'c2VjcmV0LWtleS1ieXRlcy1oZXJlLTMyLWJ5dGVzISE=',
  publicKey: 'cHVibGljLWtleS1ieXRlcy1oZXJlLTMyLWJ5dGVzIQ==',
  createdAt: 1_764_000_000_000,
});

const backends: [string, () => SecretVault][] = [
  ['MemoryVault', () => new MemoryVault()],
  ['EncryptedVault (web)', () => memoryPorts().vault()],
  ['KeychainVault (desktop)', () => new KeychainVault({ port: new MemoryKeychainPort() })],
];

for (const [name, make] of backends) {
  describe(`SecretVault contract — ${name}`, () => {
    it('reports a name that was never written as absent', async () => {
      expect(await make().load('device')).toBeNull();
    });

    it('round-trips a device identity unchanged', async () => {
      const vault = make();
      await vault.save('device', DEVICE);
      expect(await vault.load('device')).toBe(DEVICE);
    });

    it('returns the latest value after an overwrite', async () => {
      const vault = make();
      await vault.save('state', '{"epoch":0}');
      await vault.save('state', '{"epoch":1}');
      expect(await vault.load('state')).toBe('{"epoch":1}');
    });

    it('keeps names independent', async () => {
      const vault = make();
      await vault.save('device', DEVICE);
      await vault.save('state', '{"epoch":0}');
      expect(await vault.load('device')).toBe(DEVICE);
      expect(await vault.load('state')).toBe('{"epoch":0}');
    });

    it('removes, and reports the name absent afterwards', async () => {
      const vault = make();
      await vault.save('device', DEVICE);
      await vault.remove('device');
      expect(await vault.load('device')).toBeNull();
    });

    it('treats removing a missing name as success', async () => {
      await expect(make().remove('never-written')).resolves.toBeUndefined();
    });

    it('handles a large value without truncating it', async () => {
      // A key ring after many rotations is the realistic worst case, and every
      // backend has some limit it could silently exceed.
      const vault = make();
      const big = JSON.stringify({ epochs: 'x'.repeat(1200) });
      await vault.save('state', big);
      expect(await vault.load('state')).toBe(big);
    });

    it('refuses an empty secret instead of storing one', async () => {
      const vault = make();
      await expect(vault.save('device', '')).rejects.toThrow();
      expect(await vault.load('device')).toBeNull();
    });
  });
}

/**
 * Reopening is the case that decides whether an app restart keeps its identity.
 *
 * `MemoryVault` is excluded by design: its storage *is* the instance, so it has
 * nothing to reopen. The two persistent backends must both hand a new instance
 * the value an old one wrote.
 */
describe('SecretVault contract — a new instance sees what the last one wrote', () => {
  it('EncryptedVault (web): reopened over the same IndexedDB-shaped store', async () => {
    const store = memoryPorts();
    await store.vault().save('device', DEVICE);
    expect(await store.vault().load('device')).toBe(DEVICE);
  });

  it('KeychainVault (desktop): reopened over the same OS key store', async () => {
    const port = new MemoryKeychainPort();
    await new KeychainVault({ port }).save('device', DEVICE);
    expect(await new KeychainVault({ port }).load('device')).toBe(DEVICE);
  });
});
