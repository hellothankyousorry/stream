export {
  createDeviceIdentity,
  deserialiseDevice,
  serialiseDevice,
  type CreateDeviceInput,
  type DeviceIdentity,
  type Platform,
  type SerialisedDevice,
} from './device.js';
export { MemoryVault, WebStorageVault, type SecretVault } from './vault.js';
export {
  KeychainError,
  KeychainVault,
  MemoryKeychainPort,
  type KeychainErrorCode,
  type KeychainPort,
} from './vault-keychain.js';
export {
  addKey,
  createKeyRing,
  currentKey,
  deserialiseKeyRing,
  openKeyGrant,
  RECOVERY_RECIPIENT,
  rotateSpaceKey,
  sealKeyForDevice,
  sealRingForDevice,
  serialiseKeyRing,
  type KeyGrant,
  type SerialisedKeyRing,
  type SpaceKeyRing,
} from './space.js';
export {
  acceptPairingOffer,
  createPairingOffer,
  decodePairingOffer,
  encodePairingOffer,
  type PairingOffer,
} from './enrollment.js';
export type { PasskeyCeremony } from './passkey.js';
