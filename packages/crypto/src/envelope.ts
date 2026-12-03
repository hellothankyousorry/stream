/**
 * The encrypted wire format.
 *
 * One envelope carries a whole payload (an op batch, an attachment, a key
 * grant). The associated data binds the ciphertext to the routing metadata the
 * service can see, so a malicious or buggy service cannot move a batch to a
 * different device, renumber it, or replay it under another epoch: the client
 * recomputes the AAD from the metadata it received and the AEAD tag fails.
 */
import { fromBase64Url, fromUtf8, toBase64Url, toUtf8 } from './codec.js';
import { CryptoError, initialise, NONCE_BYTES, sodium } from './sodium.js';

export interface SealedEnvelope {
  /** Format version. Bumped only for incompatible changes. */
  v: 1;
  /** Space key epoch the payload was encrypted under. */
  epoch: number;
  nonce: string;
  /** Ciphertext with the Poly1305 tag appended. */
  ciphertext: string;
}

/**
 * Canonical associated data for an op batch.
 *
 * Plain concatenation is safe here because `accountId` and `deviceId` are
 * fixed-shape opaque ids and the remaining fields are integers, so no two
 * distinct tuples can produce the same string.
 */
export function batchAad(input: {
  accountId: string;
  deviceId: string;
  seqFrom: number;
  seqTo: number;
  epoch: number;
}): string {
  return `stream/batch/1|${input.accountId}|${input.deviceId}|${input.seqFrom}|${input.seqTo}|${input.epoch}`;
}

export function blobAad(input: { accountId: string; address: string }): string {
  return `stream/blob/1|${input.accountId}|${input.address}`;
}

export function grantAad(input: {
  accountId: string;
  recipientDeviceId: string;
  epoch: number;
}): string {
  return `stream/grant/1|${input.accountId}|${input.recipientDeviceId}|${input.epoch}`;
}

export async function sealBytes(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: string,
  epoch: number,
): Promise<SealedEnvelope> {
  await initialise();
  const nonce = sodium.randombytes_buf(NONCE_BYTES);
  const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    aad,
    null,
    nonce,
    key,
  );
  return {
    v: 1,
    epoch,
    nonce: toBase64Url(nonce),
    ciphertext: toBase64Url(ciphertext),
  };
}

export async function openBytes(
  key: Uint8Array,
  envelope: SealedEnvelope,
  aad: string,
): Promise<Uint8Array> {
  await initialise();
  if (envelope.v !== 1) {
    throw new CryptoError(`unsupported envelope version ${envelope.v}`, 'bad-input');
  }
  const nonce = fromBase64Url(envelope.nonce);
  if (nonce.length !== NONCE_BYTES) {
    throw new CryptoError('envelope nonce has the wrong length', 'bad-input');
  }
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      fromBase64Url(envelope.ciphertext),
      aad,
      nonce,
      key,
    );
  } catch {
    // Wrong key, wrong AAD or a tampered ciphertext — deliberately indistinguishable.
    throw new CryptoError(
      'payload could not be decrypted or failed authentication',
      'decrypt-failed',
    );
  }
}

export async function sealJson(
  key: Uint8Array,
  value: unknown,
  aad: string,
  epoch: number,
): Promise<SealedEnvelope> {
  return sealBytes(key, toUtf8(JSON.stringify(value)), aad, epoch);
}

export async function openJson<T>(
  key: Uint8Array,
  envelope: SealedEnvelope,
  aad: string,
): Promise<T> {
  const bytes = await openBytes(key, envelope, aad);
  try {
    return JSON.parse(fromUtf8(bytes)) as T;
  } catch {
    throw new CryptoError('decrypted payload is not valid JSON', 'bad-input');
  }
}
