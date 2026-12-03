/**
 * Attachment transfer.
 *
 * Bytes are encrypted with the space key and stored under an address derived
 * from the *plaintext* hash, keyed by the space key (ADR-0006 + ADR-0013):
 * identical files deduplicate inside one account, while the address stays
 * meaningless to the service.
 *
 * Integrity and recovery:
 *  - the AEAD tag proves the ciphertext was not modified in transit or at rest;
 *  - the caller supplies the expected SHA-256 (it travels with the attachment's
 *    metadata as a normal op) and a mismatch is a hard error, never a warning;
 *  - uploads are idempotent by address, so retrying after a dropped response is
 *    free, and the local copy is only considered synced once the service
 *    acknowledges the address.
 *
 * Not implemented yet (documented, not pretended): resumable chunked upload for
 * files larger than one request. See docs/SECURITY.md §9.
 */
import type { EncryptedBlob } from '@stream/core';
import { blobAddress, blobAad, openBytes, sealBytes, sha256, sha256Hex } from '@stream/crypto';
import type { SpaceKeyRing } from '@stream/identity';
import type { SyncHttp } from './http.js';
import { SyncHttpError } from './http.js';

export class BlobIntegrityError extends Error {
  constructor(
    readonly address: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`attachment ${address} failed its integrity check`);
    this.name = 'BlobIntegrityError';
  }
}

export interface BlobClientOptions {
  http: SyncHttp;
  accountId: string;
  ring: () => SpaceKeyRing;
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface UploadResult {
  address: string;
  size: number;
  epoch: number;
  /** True when the service already had this address (content-addressed dedupe). */
  deduplicated: boolean;
  attempts: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class BlobClient {
  private readonly http: SyncHttp;
  private readonly accountId: string;
  private readonly ring: () => SpaceKeyRing;
  private readonly attempts: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: BlobClientOptions) {
    this.http = options.http;
    this.accountId = options.accountId;
    this.ring = options.ring;
    this.attempts = options.attempts ?? 3;
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** Address `bytes` would get under the current epoch. No network call. */
  async addressOf(bytes: Uint8Array): Promise<string> {
    const ring = this.ring();
    const key = ring.keys.get(ring.epoch);
    if (!key) throw new Error(`no space key for epoch ${ring.epoch}`);
    return blobAddress(key, await sha256(bytes));
  }

  async upload(bytes: Uint8Array): Promise<UploadResult> {
    const ring = this.ring();
    const epoch = ring.epoch;
    const key = ring.keys.get(epoch);
    if (!key) throw new Error(`no space key for epoch ${epoch}`);

    const address = await blobAddress(key, await sha256(bytes));
    const sealed = await sealBytes(
      key,
      bytes,
      blobAad({ accountId: this.accountId, address }),
      epoch,
    );

    let lastError: unknown = null;
    for (let attempt = 1; attempt <= this.attempts; attempt += 1) {
      try {
        const response = await this.http.put<{ address: string; stored: boolean }>(
          `/v1/blobs/${address}`,
          { size: bytes.length, nonce: sealed.nonce, ciphertext: sealed.ciphertext },
        );
        return {
          address: response.address,
          size: bytes.length,
          epoch,
          deduplicated: !response.stored,
          attempts: attempt,
        };
      } catch (error) {
        lastError = error;
        if (!(error instanceof SyncHttpError) || !error.isTransient) break;
        if (attempt < this.attempts) await this.sleep(50 * 3 ** (attempt - 1));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('attachment upload failed');
  }

  /**
   * Downloads and verifies. `expectedSha256` comes from the attachment metadata,
   * which is itself authenticated by the op log, so a mismatch means the stored
   * bytes are not the bytes that were uploaded.
   *
   * When `epoch` is omitted every known key is tried: the AEAD tag is the test,
   * so a wrong key cannot silently produce garbage.
   */
  async download(
    address: string,
    expectedSha256: string,
    options: { epoch?: number } = {},
  ): Promise<Uint8Array> {
    const blob = await this.http.get<EncryptedBlob>(`/v1/blobs/${address}`);
    const candidates = this.candidateKeys(options.epoch);

    let lastError: unknown = null;
    for (const { epoch, key } of candidates) {
      try {
        const bytes = await openBytes(
          key,
          { v: 1, epoch, nonce: blob.nonce, ciphertext: blob.ciphertext },
          blobAad({ accountId: this.accountId, address }),
        );
        const actual = await sha256Hex(bytes);
        if (actual !== expectedSha256) {
          throw new BlobIntegrityError(address, expectedSha256, actual);
        }
        return bytes;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`attachment ${address} is unreadable`);
  }

  /** Newest first: most blobs belong to the epoch that was current when written. */
  private candidateKeys(explicit?: number): Array<{ epoch: number; key: Uint8Array }> {
    const ring = this.ring();
    if (explicit !== undefined) {
      const key = ring.keys.get(explicit);
      return key ? [{ epoch: explicit, key }] : [];
    }
    return [...ring.keys.entries()]
      .sort((left, right) => right[0] - left[0])
      .map(([epoch, key]) => ({ epoch, key }));
  }
}
