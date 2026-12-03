/**
 * Key material and the two key operations Stream needs.
 *
 * Two distinct problems, two distinct primitives — conflating them is a common
 * source of security bugs (see docs/SECURITY.md §2):
 *
 *  1. **Wrapping a secret for one specific device.** `crypto_box_seal` is
 *     libsodium's anonymous sealed box: ephemeral X25519 ECDH against the
 *     recipient key, then XSalsa20-Poly1305. Only the holder of the recipient
 *     secret key can open it, and the sender stays anonymous. This is what
 *     distributes the space key, so the service can relay it without ever being
 *     able to read it.
 *  2. **Encrypting bulk data at rest in the service.** A symmetric AEAD
 *     (XChaCha20-Poly1305, 24-byte nonce) in `envelope.ts`.
 *
 * Nothing here is home-grown: every call is a named libsodium function.
 */
import { toBase64Url, toUtf8 } from './codec.js';
import { CryptoError, initialise, KEY_BYTES, sodium } from './sodium.js';

type Sodium = typeof sodium;

/** 8-byte context string, required by libsodium's KDF. */
const KDF_CONTEXT = 'StreamK1';

export interface DeviceKeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

async function lib(): Promise<Sodium> {
  await initialise();
  return sodium;
}

export async function randomBytes(length: number): Promise<Uint8Array> {
  const s = await lib();
  if (!Number.isInteger(length) || length < 1) {
    throw new CryptoError('length must be a positive integer', 'bad-input');
  }
  return s.randombytes_buf(length);
}

/** A fresh X25519 key pair for one device. */
export async function generateDeviceKeyPair(): Promise<DeviceKeyPair> {
  const s = await lib();
  const pair = s.crypto_box_keypair();
  return { publicKey: pair.publicKey, secretKey: pair.privateKey };
}

/** A fresh 256-bit space key. */
export async function generateSpaceKey(): Promise<Uint8Array> {
  return randomBytes(KEY_BYTES);
}

/**
 * Derives the epoch-0 space key from the account master key.
 *
 * Epoch 0 is derived rather than random so that a device restored from the
 * recovery phrase reconstructs exactly the same key without needing any other
 * device online. Later epochs are random and distributed through sealed
 * envelopes (see @stream/identity `rotateSpaceKey`).
 */
export async function deriveSpaceKey(masterKey: Uint8Array, epoch: number): Promise<Uint8Array> {
  const s = await lib();
  if (masterKey.length !== KEY_BYTES) {
    throw new CryptoError('master key must be 32 bytes', 'bad-key');
  }
  if (epoch !== 0) {
    throw new CryptoError('only epoch 0 is derived from the master key', 'bad-input');
  }
  return s.crypto_kdf_derive_from_key(KEY_BYTES, 1, KDF_CONTEXT, masterKey);
}

/**
 * The account's recovery key pair, derived deterministically from the master key.
 *
 * It exists so that key rotation can hand the new space key to "whoever holds the
 * recovery phrase" without the service knowing that key and without requiring an
 * online device at recovery time. Devices set up with the phrase hold this key;
 * devices that merely joined do not.
 */
export async function deriveRecoveryKeyPair(masterKey: Uint8Array): Promise<DeviceKeyPair> {
  const s = await lib();
  if (masterKey.length !== KEY_BYTES) {
    throw new CryptoError('master key must be 32 bytes', 'bad-key');
  }
  const seed = s.crypto_kdf_derive_from_key(KEY_BYTES, 0, 'StreamRK', masterKey);
  const pair = s.crypto_box_seed_keypair(seed);
  return { publicKey: pair.publicKey, secretKey: pair.privateKey };
}

/** Seals `payload` so that only the holder of the recipient secret key can read it. */
export async function sealToDevice(
  recipientPublicKey: Uint8Array,
  payload: Uint8Array | string,
): Promise<Uint8Array> {
  const s = await lib();
  if (recipientPublicKey.length !== 32) {
    throw new CryptoError('recipient public key must be 32 bytes', 'bad-key');
  }
  const message = typeof payload === 'string' ? toUtf8(payload) : payload;
  return s.crypto_box_seal(message, recipientPublicKey);
}

/** Opens a sealed box. Throws {@link CryptoError} when the key does not match. */
export async function openSealed(keys: DeviceKeyPair, sealed: Uint8Array): Promise<Uint8Array> {
  const s = await lib();
  try {
    return s.crypto_box_seal_open(sealed, keys.publicKey, keys.secretKey);
  } catch {
    // libsodium throws a bare string here; never let it leak through as-is.
    throw new CryptoError('sealed box could not be opened with this device key', 'decrypt-failed');
  }
}

/** SHA-256 of the given bytes. Used for attachment integrity, never for passwords. */
export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const s = await lib();
  return s.crypto_hash_sha256(bytes);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await sha256(bytes);
  let out = '';
  for (const byte of digest) out += byte.toString(16).padStart(2, '0');
  return out;
}

/**
 * Attachment address: `HMAC-SHA-512/256(spaceKey, contentHash)`.
 *
 * ADR-0006 requires content addressing so identical files are stored once. Using
 * the raw file hash as the address would let the service correlate uploads with
 * files it already knows (a public PDF, a leaked document). Keying the address
 * with the space key keeps deduplication working *inside* one account while
 * making the identifier meaningless to the server.
 */
export async function blobAddress(spaceKey: Uint8Array, contentHash: Uint8Array): Promise<string> {
  const s = await lib();
  return toBase64Url(s.crypto_auth(contentHash, spaceKey));
}

/** True when two byte arrays are equal, in time independent of their content. */
export async function equalBytes(a: Uint8Array, b: Uint8Array): Promise<boolean> {
  const s = await lib();
  if (a.length !== b.length) return false;
  return s.memcmp(a, b);
}
