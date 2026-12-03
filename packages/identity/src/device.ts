/**
 * Device identity.
 *
 * A device is identified by a stable id (used by the op log's HLC and by the
 * service's routing) and by an X25519 key pair whose secret half never leaves
 * the device. The public half is registered with the service so that other
 * devices can seal key grants to it.
 *
 * The device id is *not* an account id: one person may have several devices,
 * and losing a device must never mean losing the account.
 */
import { newId } from '@stream/core';
import { generateDeviceKeyPair, fromBase64Url, toBase64Url } from '@stream/crypto';

export type Platform = 'web' | 'desktop' | 'mobile';

export interface DeviceIdentity {
  id: string;
  name: string;
  platform: Platform;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  createdAt: number;
}

export interface CreateDeviceInput {
  name: string;
  platform: Platform;
  /** Injectable for tests; production always generates a fresh id. */
  id?: string;
  now?: number;
}

export async function createDeviceIdentity(input: CreateDeviceInput): Promise<DeviceIdentity> {
  const keys = await generateDeviceKeyPair();
  return {
    id: input.id ?? newId(),
    name: input.name,
    platform: input.platform,
    publicKey: keys.publicKey,
    secretKey: keys.secretKey,
    createdAt: input.now ?? Date.now(),
  };
}

/** Wire/at-rest form. Keys are base64url so the value survives JSON intact. */
export interface SerialisedDevice {
  id: string;
  name: string;
  platform: Platform;
  publicKey: string;
  secretKey: string;
  createdAt: number;
}

export function serialiseDevice(device: DeviceIdentity): SerialisedDevice {
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    publicKey: toBase64Url(device.publicKey),
    secretKey: toBase64Url(device.secretKey),
    createdAt: device.createdAt,
  };
}

export function deserialiseDevice(value: SerialisedDevice): DeviceIdentity {
  if (!value.id || !value.publicKey || !value.secretKey) {
    throw new Error('serialised device is missing key material');
  }
  return {
    id: value.id,
    name: value.name,
    platform: value.platform,
    publicKey: fromBase64Url(value.publicKey),
    secretKey: fromBase64Url(value.secretKey),
    createdAt: value.createdAt,
  };
}
