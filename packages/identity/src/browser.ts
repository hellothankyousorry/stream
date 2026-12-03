/**
 * Browser-only surface of `@stream/identity`.
 *
 * Kept separate from the root export so that node code (service, CLI, tests)
 * never pulls `navigator.credentials` or `indexedDB` into its module graph.
 */
export { createBrowserPasskeyCeremony, passkeysAvailable } from './passkey-browser.js';
export {
  EncryptedVault,
  VaultError,
  type CipherStore,
  type EncryptedVaultOptions,
  type VaultErrorCode,
  type WrappingKeyStore,
} from './vault-crypto.js';
