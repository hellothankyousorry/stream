/**
 * The wire contract between a Stream device and the sync service.
 *
 * These types are shared by both sides on purpose: the service is a *dumb relay*
 * for ciphertext, so the contract is the only thing that has to agree. Nothing
 * here describes domain content — the service cannot see entities, fields or
 * values, which is why this type is stable while the domain model keeps moving.
 *
 * Lives in `@stream/core` (types only, no runtime) so that neither the client nor
 * the service has to depend on the other.
 */
import type { VectorClock } from './sync-types.js';

export type DevicePlatform = 'web' | 'desktop' | 'mobile';

export interface DeviceRegistration {
  deviceId: string;
  name: string;
  platform: DevicePlatform;
  /** base64url X25519 public key. Never a secret. */
  publicKey: string;
  /** Space-key epoch this device is encrypting with. */
  keyEpoch: number;
}

export interface DeviceRecord extends DeviceRegistration {
  createdAt: number;
  revokedAt: number | null;
  lastSeenAt: number | null;
}

export interface AccountRecord {
  accountId: string;
  keyEpoch: number;
  createdAt: number;
  deviceCount: number;
  /** base64url X25519 public key derived from the recovery phrase, if published. */
  recoveryPublicKey: string | null;
}

/**
 * One contiguous range of ops from one device, encrypted.
 *
 * `seqFrom`/`seqTo` are plaintext because the service must be able to answer
 * "what is this device missing"; everything else inside is ciphertext.
 */
export interface EncryptedBatch {
  id: string;
  deviceId: string;
  seqFrom: number;
  seqTo: number;
  epoch: number;
  nonce: string;
  ciphertext: string;
  createdAt: number;
}

export interface KeyGrantRecord {
  id: string;
  recipientDeviceId: string;
  epoch: number;
  grantedBy: string;
  sealed: string;
  createdAt: number;
}

export interface EncryptedBlob {
  address: string;
  size: number;
  nonce: string;
  ciphertext: string;
}

export interface HandshakeRequest {
  clocks: VectorClock;
}

export interface HandshakeResponse {
  accountId: string;
  keyEpoch: number;
  clocks: VectorClock;
}

export interface ExchangeRequest {
  clocks: VectorClock;
  batches: Array<Omit<EncryptedBatch, 'deviceId' | 'createdAt'>>;
}

export interface ExchangeResponse {
  keyEpoch: number;
  clocks: VectorClock;
  batches: EncryptedBatch[];
  accepted: number;
  rejected: number;
  /** Batch ids the service refused, so the client can surface why. */
  rejections: Array<{ id: string; reason: string }>;
}

export interface ErrorResponse {
  error: string;
  message: string;
}
