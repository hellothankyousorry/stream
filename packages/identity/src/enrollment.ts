/**
 * Adding a new device.
 *
 * The service can authenticate the account (that is what passkeys are for) but
 * it cannot hand out the space key, because it never has it. So joining is a
 * two-party ceremony between devices:
 *
 *   1. the new device publishes an *offer* (its id, name and public key) — a
 *      short text code the user carries between devices;
 *   2. an already-authorized device turns the offer into a *key grant*: the
 *      current space key sealed to the new device's public key;
 *   3. the new device opens the grant with its own secret key.
 *
 * The service only relays the grant. Neither step 1 nor step 3 requires the
 * other device to still be online afterwards.
 */
import { fromBase64Url, toBase64Url } from '@stream/crypto';
import type { DeviceIdentity, Platform } from './device.js';

const PREFIX = 'STREAM1-';

export interface PairingOffer {
  v: 1;
  accountId: string;
  deviceId: string;
  deviceName: string;
  platform: Platform;
  publicKey: string;
  createdAt: number;
}

export function createPairingOffer(input: {
  device: DeviceIdentity;
  accountId: string;
  now?: number;
}): { offer: PairingOffer; code: string } {
  const offer: PairingOffer = {
    v: 1,
    accountId: input.accountId,
    deviceId: input.device.id,
    deviceName: input.device.name,
    platform: input.device.platform,
    publicKey: toBase64Url(input.device.publicKey),
    createdAt: input.now ?? Date.now(),
  };
  return { offer, code: encodePairingOffer(offer) };
}

export function encodePairingOffer(offer: PairingOffer): string {
  return PREFIX + toBase64Url(new TextEncoder().encode(JSON.stringify(offer)));
}

export function decodePairingOffer(code: string): PairingOffer {
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX)) {
    throw new Error('pairing code has an unknown prefix');
  }
  let parsed: unknown;
  try {
    const json = new TextDecoder().decode(fromBase64Url(trimmed.slice(PREFIX.length)));
    parsed = JSON.parse(json);
  } catch {
    throw new Error('pairing code is not valid');
  }
  if (typeof parsed !== 'object' || parsed === null) throw new Error('pairing code is empty');
  const offer = parsed as Partial<PairingOffer>;
  if (offer.v !== 1) throw new Error(`unsupported pairing version ${String(offer.v)}`);
  if (!offer.accountId || !offer.deviceId || !offer.publicKey) {
    throw new Error('pairing code is missing required fields');
  }
  const publicKey = fromBase64Url(offer.publicKey);
  if (publicKey.length !== 32) throw new Error('pairing code public key is malformed');
  return {
    v: 1,
    accountId: offer.accountId,
    deviceId: offer.deviceId,
    deviceName: offer.deviceName ?? 'unknown device',
    platform: offer.platform ?? 'web',
    publicKey: offer.publicKey,
    createdAt: offer.createdAt ?? 0,
  };
}

/** Opens a pairing code into the fields the granting device needs. */
export function acceptPairingOffer(input: { code: string; accountId: string }): {
  deviceId: string;
  deviceName: string;
  platform: Platform;
  publicKey: Uint8Array;
} {
  const offer = decodePairingOffer(input.code);
  if (offer.accountId !== input.accountId) {
    throw new Error('pairing code belongs to a different account');
  }
  return {
    deviceId: offer.deviceId,
    deviceName: offer.deviceName,
    platform: offer.platform,
    publicKey: fromBase64Url(offer.publicKey),
  };
}
