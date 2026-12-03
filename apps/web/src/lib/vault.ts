/**
 * Browser adapters for `EncryptedVault`.
 *
 * `indexedDB` has to hold both halves, and the asymmetry between them is the
 * whole point:
 *
 *  - entries are `Uint8Array` ciphertext, so reading them yields nothing usable;
 *  - the wrapping key is a `CryptoKey` created with `extractable: false`.
 *    IndexedDB stores it through structured clone, which preserves that flag:
 *    reading it back gives a handle the page can *use* but cannot export.
 *
 * There is no localStorage path any more. That is deliberate — see ADR-0016.
 */
import { EncryptedVault, type CipherStore, type WrappingKeyStore } from '@stream/identity/browser';
import { VAULT_ENTRIES, VAULT_KEYS, idbDelete, idbGet, idbPut } from './idb';

class IndexedDbCiphers implements CipherStore {
  async get(key: string): Promise<Uint8Array | null> {
    const value = await idbGet<unknown>(VAULT_ENTRIES, key);
    return value instanceof Uint8Array ? value : null;
  }

  async put(key: string, value: Uint8Array): Promise<void> {
    await idbPut(VAULT_ENTRIES, key, value);
  }

  async delete(key: string): Promise<void> {
    await idbDelete(VAULT_ENTRIES, key);
  }
}

class IndexedDbKeys implements WrappingKeyStore {
  async load(): Promise<CryptoKey | null> {
    const value = await idbGet<unknown>(VAULT_KEYS, 'wrapping');
    return value instanceof CryptoKey ? value : null;
  }

  async save(key: CryptoKey): Promise<void> {
    await idbPut(VAULT_KEYS, 'wrapping', key);
  }
}

let singleton: EncryptedVault | null = null;

export function createBrowserVault(): EncryptedVault {
  singleton ??= new EncryptedVault({
    ciphers: new IndexedDbCiphers(),
    keys: new IndexedDbKeys(),
  });
  return singleton;
}
