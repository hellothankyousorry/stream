/**
 * The space key ring.
 *
 * The account has one master key (recoverable from a phrase) and a *ring* of
 * space keys, one per epoch. Rotation happens when a device is revoked: new
 * writes use the newest key, so a revoked device cannot read anything written
 * after it was cut off. Old keys are kept because history encrypted under them
 * is still needed by devices that have not caught up yet — throwing them away
 * would make old batches undecryptable.
 *
 * Epoch 0 is derived from the master key, every later epoch is random and
 * delivered through sealed key grants. That asymmetry is intentional: it lets a
 * device restored from the recovery phrase decrypt the account without needing
 * any other device to be online.
 */
import {
  deriveSpaceKey,
  fromBase64Url,
  fromUtf8,
  generateSpaceKey,
  openSealed,
  sealToDevice,
  toBase64Url,
} from '@stream/crypto';

export interface SpaceKeyRing {
  /** Highest epoch this device knows. New writes use `keys.get(epoch)`. */
  epoch: number;
  keys: Map<number, Uint8Array>;
}

export async function createKeyRing(masterKey: Uint8Array): Promise<SpaceKeyRing> {
  const key = await deriveSpaceKey(masterKey, 0);
  return { epoch: 0, keys: new Map([[0, key]]) };
}

export function currentKey(ring: SpaceKeyRing): Uint8Array {
  const key = ring.keys.get(ring.epoch);
  if (!key) throw new Error(`key ring has no key for epoch ${ring.epoch}`);
  return key;
}

/** Adds a key received through a grant, keeping older epochs intact. */
export function addKey(ring: SpaceKeyRing, epoch: number, key: Uint8Array): SpaceKeyRing {
  const keys = new Map(ring.keys);
  keys.set(epoch, key);
  return { epoch: Math.max(ring.epoch, epoch), keys };
}

/** Creates the next epoch. Call this after revoking a device. */
export async function rotateSpaceKey(ring: SpaceKeyRing): Promise<SpaceKeyRing> {
  const epoch = ring.epoch + 1;
  return addKey(ring, epoch, await generateSpaceKey());
}

export interface SerialisedKeyRing {
  epoch: number;
  keys: Record<string, string>;
}

export function serialiseKeyRing(ring: SpaceKeyRing): SerialisedKeyRing {
  const keys: Record<string, string> = {};
  for (const [epoch, key] of ring.keys) keys[String(epoch)] = toBase64Url(key);
  return { epoch: ring.epoch, keys };
}

export function deserialiseKeyRing(value: SerialisedKeyRing): SpaceKeyRing {
  const keys = new Map<number, Uint8Array>();
  for (const [epoch, encoded] of Object.entries(value.keys)) {
    keys.set(Number(epoch), fromBase64Url(encoded));
  }
  // Epoch -1 means "enrolled but not yet keyed": a device that has claimed a
  // join request but has not received its first grant. Reading a key then fails
  // loudly, which is the correct behaviour.
  if (value.epoch < 0 && keys.size === 0) return { epoch: -1, keys };
  if (!keys.has(value.epoch)) throw new Error(`key ring is missing epoch ${value.epoch}`);
  return { epoch: value.epoch, keys };
}

/**
 * Wraps one epoch's key inside a sealed box addressed to a single device.
 *
 * The plaintext carries the routing metadata (`accountId`, `deviceId`, `epoch`)
 * because a sealed box has no associated data. The receiver checks that metadata
 * against what the service claimed when it handed the grant over, so a service
 * that re-labels or re-targets a grant is detected instead of silently
 * corrupting the key ring.
 */
export interface KeyGrant {
  accountId: string;
  recipientDeviceId: string;
  epoch: number;
  grantedBy: string;
  issuedAt: number;
  sealed: string;
}

interface KeyGrantPayload {
  v: 1;
  accountId: string;
  deviceId: string;
  epoch: number;
  key: string;
}

export async function sealKeyForDevice(input: {
  ring: SpaceKeyRing;
  accountId: string;
  recipientDeviceId: string;
  recipientPublicKey: Uint8Array;
  grantedBy: string;
  epoch?: number;
  now?: number;
}): Promise<KeyGrant> {
  const epoch = input.epoch ?? input.ring.epoch;
  const key = input.ring.keys.get(epoch);
  if (!key) throw new Error(`key ring has no key for epoch ${epoch}`);
  const payload: KeyGrantPayload = {
    v: 1,
    accountId: input.accountId,
    deviceId: input.recipientDeviceId,
    epoch,
    key: toBase64Url(key),
  };
  const sealed = await sealToDevice(input.recipientPublicKey, JSON.stringify(payload));
  return {
    accountId: input.accountId,
    recipientDeviceId: input.recipientDeviceId,
    epoch,
    grantedBy: input.grantedBy,
    issuedAt: input.now ?? Date.now(),
    sealed: toBase64Url(sealed),
  };
}

/** Recipient id used for grants addressed to the recovery key instead of a device. */
export const RECOVERY_RECIPIENT = 'recovery';

/**
 * Seals **every** epoch in the ring to one recipient, one grant per epoch.
 *
 * A device that joins after a rotation would otherwise receive only the newest
 * key and be unable to read anything written before it — silently, because the
 * batches just come back as `unreadableEpochs`. History belongs to the account,
 * not to the epoch that happened to be current when a device was added, so the
 * authorized device hands over the whole ring. Authorization is the join
 * approval; the number of epochs is not a security boundary.
 */
export async function sealRingForDevice(input: {
  ring: SpaceKeyRing;
  accountId: string;
  recipientDeviceId: string;
  recipientPublicKey: Uint8Array;
  grantedBy: string;
  now?: number;
}): Promise<KeyGrant[]> {
  const epochs = [...input.ring.keys.keys()].sort((left, right) => left - right);
  const grants: KeyGrant[] = [];
  for (const epoch of epochs) {
    grants.push(
      await sealKeyForDevice({
        ring: input.ring,
        accountId: input.accountId,
        recipientDeviceId: input.recipientDeviceId,
        recipientPublicKey: input.recipientPublicKey,
        grantedBy: input.grantedBy,
        epoch,
        ...(input.now === undefined ? {} : { now: input.now }),
      }),
    );
  }
  return grants;
}

/**
 * Opens a key grant with whichever key actually matches it.
 *
 * `keys` is tried in order — a device first tries its own identity key, then the
 * recovery key if it holds one. The sealed box itself decides: no key means no
 * plaintext, and the metadata check below then proves it was meant for us.
 */
export async function openKeyGrant(input: {
  keys: Array<{ publicKey: Uint8Array; secretKey: Uint8Array }>;
  expectedRecipientId: string;
  accountId: string;
  epoch: number;
  sealed: string;
}): Promise<Uint8Array> {
  if (!input.accountId) throw new Error('account id is required to open a key grant');

  let opened: Uint8Array | null = null;
  let lastError: unknown = null;
  for (const candidate of input.keys) {
    try {
      opened = await openSealed({ ...candidate }, fromBase64Url(input.sealed));
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!opened) {
    throw lastError instanceof Error ? lastError : new Error('key grant could not be opened');
  }
  let payload: KeyGrantPayload;
  try {
    payload = JSON.parse(fromUtf8(opened)) as KeyGrantPayload;
  } catch {
    throw new Error('key grant payload is not valid JSON');
  }
  if (payload.v !== 1) throw new Error(`unsupported key grant version ${String(payload.v)}`);
  if (payload.accountId !== input.accountId) {
    throw new Error('key grant is addressed to a different account');
  }
  if (payload.deviceId !== input.expectedRecipientId) {
    throw new Error('key grant is addressed to a different recipient');
  }
  if (payload.epoch !== input.epoch) {
    throw new Error('key grant epoch does not match the record');
  }
  return fromBase64Url(payload.key);
}
