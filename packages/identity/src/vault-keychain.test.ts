import { describe, expect, it } from 'vitest';
import type { SecretVault } from './vault.js';
import {
  KeychainError,
  KeychainVault,
  MemoryKeychainPort,
  type KeychainPort,
} from './vault-keychain.js';

function makeVault(namespace?: string): { vault: KeychainVault; port: MemoryKeychainPort } {
  const port = new MemoryKeychainPort();
  return {
    port,
    vault: new KeychainVault({ port, ...(namespace ? { namespace } : {}) }),
  };
}

describe('KeychainVault', () => {
  it('satisfies SecretVault, so the sync client cannot tell it apart', () => {
    const { vault } = makeVault();
    const asPort: SecretVault = vault;
    expect(typeof asPort.load).toBe('function');
    expect(typeof asPort.save).toBe('function');
    expect(typeof asPort.remove).toBe('function');
  });

  it('round-trips a device identity', async () => {
    const { vault } = makeVault();
    const value = JSON.stringify({ id: 'dev-1', secretKey: 'AAAA' });
    await vault.save('device', value);
    expect(await vault.load('device')).toBe(value);
  });

  it('returns null for a name that was never written', async () => {
    const { vault } = makeVault();
    expect(await vault.load('device')).toBeNull();
  });

  it('namespaces every name so one OS store can host several profiles', async () => {
    const { vault, port } = makeVault('stream.desktop');
    await vault.save('device', 'x');
    expect([...port.entries().keys()]).toEqual(['stream.desktop.device']);
  });

  it('removes, and removing twice is not an error', async () => {
    const { vault } = makeVault();
    await vault.save('state', 'x');
    await vault.remove('state');
    expect(await vault.load('state')).toBeNull();
    await vault.remove('state');
  });

  it('refuses to write an empty secret', async () => {
    const { vault, port } = makeVault();
    await expect(vault.save('device', '')).rejects.toBeInstanceOf(KeychainError);
    expect(port.entries().size).toBe(0);
  });

  /**
   * The single most important assertion in this file.
   *
   * If a key store failure came back as `null`, the sync client would treat the
   * device as brand new, mint a fresh identity and start pushing ops under it.
   * The user would see their device silently lose its history, and nothing
   * would be logged as an error. Absent and unreadable must stay different.
   */
  it('propagates a read failure instead of reporting "no secret"', async () => {
    const port: KeychainPort = {
      get: () => Promise.reject(new KeychainError('unavailable', 'dpapi failed')),
      set: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    };
    const vault = new KeychainVault({ port });
    await expect(vault.load('device')).rejects.toBeInstanceOf(KeychainError);
  });

  it('propagates a write failure instead of pretending the secret is stored', async () => {
    const port: KeychainPort = {
      get: () => Promise.resolve(null),
      set: () => Promise.reject(new KeychainError('denied', 'access denied')),
      delete: () => Promise.resolve(),
    };
    const vault = new KeychainVault({ port });
    await expect(vault.save('device', 'x')).rejects.toBeInstanceOf(KeychainError);
  });

  it('keeps the failure code so the UI can offer the right next step', async () => {
    const port: KeychainPort = {
      get: () => Promise.reject(new KeychainError('foreign-profile', 'another user')),
      set: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    };
    const vault = new KeychainVault({ port });
    const error = await vault.load('device').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeychainError);
    expect((error as KeychainError).code).toBe('foreign-profile');
  });
});

describe('MemoryKeychainPort', () => {
  it('is an honest in-memory double and nothing more', async () => {
    const port = new MemoryKeychainPort();
    expect(await port.get('a')).toBeNull();
    await port.set('a', '1');
    expect(await port.get('a')).toBe('1');
    await port.delete('a');
    expect(await port.get('a')).toBeNull();
    expect(port.entries().size).toBe(0);
  });
});
