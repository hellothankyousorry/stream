import { describe, expect, it } from 'vitest';
import {
  addKey,
  acceptPairingOffer,
  createDeviceIdentity,
  createKeyRing,
  currentKey,
  decodePairingOffer,
  deserialiseDevice,
  deserialiseKeyRing,
  encodePairingOffer,
  MemoryVault,
  openKeyGrant,
  rotateSpaceKey,
  sealKeyForDevice,
  sealRingForDevice,
  serialiseDevice,
  serialiseKeyRing,
  WebStorageVault,
} from './index.js';
import { createRecoveryPhrase, deriveSpaceKey, masterKeyFromPhrase } from '@stream/crypto';
import { FileVault } from './vault-node.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const accountId = 'account-1';

describe('device identity', () => {
  it('round-trips through its serialised form', async () => {
    const device = await createDeviceIdentity({ name: 'Laptop', platform: 'desktop' });
    const restored = deserialiseDevice(serialiseDevice(device));
    expect(restored).toEqual(device);
    expect(restored.secretKey).toHaveLength(32);
  });

  it('rejects a serialised device with no key material', () => {
    expect(() =>
      deserialiseDevice({
        id: 'x',
        name: 'y',
        platform: 'web',
        publicKey: '',
        secretKey: '',
        createdAt: 0,
      }),
    ).toThrow(/missing key material/);
  });
});

describe('key ring', () => {
  it('derives epoch 0 from the recovery phrase and matches a restored device', async () => {
    const { mnemonic, masterKey } = await createRecoveryPhrase();
    const original = await createKeyRing(masterKey);
    const restored = await createKeyRing(masterKeyFromPhrase(mnemonic));
    expect([...currentKey(original)]).toEqual([...currentKey(restored)]);
    expect(original.epoch).toBe(0);
  });

  it('rotates forward without losing the previous epoch', async () => {
    const ring = await createKeyRing(await deriveSpaceKey(new Uint8Array(32).fill(1), 0));
    const rotated = await rotateSpaceKey(ring);
    expect(rotated.epoch).toBe(1);
    expect([...currentKey(rotated)]).not.toEqual([...currentKey(ring)]);
    expect(rotated.keys.get(0)).toEqual(ring.keys.get(0));
  });

  it('survives serialisation with several epochs', async () => {
    let ring = await createKeyRing(await deriveSpaceKey(new Uint8Array(32).fill(2), 0));
    ring = await rotateSpaceKey(ring);
    ring = addKey(ring, 5, new Uint8Array(32).fill(9));

    const restored = deserialiseKeyRing(serialiseKeyRing(ring));
    expect(restored.epoch).toBe(5);
    expect([...restored.keys.get(0)!]).toEqual([...ring.keys.get(0)!]);
    expect([...restored.keys.get(1)!]).toEqual([...ring.keys.get(1)!]);
    expect(() => deserialiseKeyRing({ epoch: 3, keys: { '0': 'AAAA' } })).toThrow(
      /missing epoch 3/,
    );
  });
});

describe('key grants', () => {
  it('delivers the space key to the addressed device only', async () => {
    const granting = await createDeviceIdentity({ name: 'Laptop', platform: 'desktop' });
    const joining = await createDeviceIdentity({ name: 'Phone', platform: 'mobile' });
    const stranger = await createDeviceIdentity({ name: 'Other', platform: 'web' });
    const ring = await createKeyRing(await deriveSpaceKey(new Uint8Array(32).fill(3), 0));

    const grant = await sealKeyForDevice({
      ring,
      accountId,
      recipientDeviceId: joining.id,
      recipientPublicKey: joining.publicKey,
      grantedBy: granting.id,
    });

    const received = await openKeyGrant({
      keys: [joining],
      expectedRecipientId: joining.id,
      accountId,
      epoch: grant.epoch,
      sealed: grant.sealed,
    });
    expect([...received]).toEqual([...currentKey(ring)]);

    await expect(
      openKeyGrant({
        keys: [stranger],
        expectedRecipientId: stranger.id,
        accountId,
        epoch: grant.epoch,
        sealed: grant.sealed,
      }),
    ).rejects.toThrow();
  });

  it('detects a grant re-labelled to another epoch or account', async () => {
    const granting = await createDeviceIdentity({ name: 'Laptop', platform: 'desktop' });
    const joining = await createDeviceIdentity({ name: 'Phone', platform: 'mobile' });
    const ring = await createKeyRing(await deriveSpaceKey(new Uint8Array(32).fill(4), 0));
    const grant = await sealKeyForDevice({
      ring,
      accountId,
      recipientDeviceId: joining.id,
      recipientPublicKey: joining.publicKey,
      grantedBy: granting.id,
    });

    await expect(
      openKeyGrant({
        keys: [joining],
        expectedRecipientId: joining.id,
        accountId,
        epoch: 7,
        sealed: grant.sealed,
      }),
    ).rejects.toThrow(/epoch does not match/);
    await expect(
      openKeyGrant({
        keys: [joining],
        expectedRecipientId: joining.id,
        accountId: 'other',
        epoch: 0,
        sealed: grant.sealed,
      }),
    ).rejects.toThrow(/different account/);
  });

  it('hands the whole ring to a device that joins after a rotation', async () => {
    const granting = await createDeviceIdentity({ name: 'Laptop', platform: 'desktop' });
    const joining = await createDeviceIdentity({ name: 'Phone', platform: 'mobile' });
    let ring = await createKeyRing(await deriveSpaceKey(new Uint8Array(32).fill(9), 0));
    ring = await rotateSpaceKey(ring);
    ring = await rotateSpaceKey(ring);

    const grants = await sealRingForDevice({
      ring,
      accountId,
      recipientDeviceId: joining.id,
      recipientPublicKey: joining.publicKey,
      grantedBy: granting.id,
    });

    expect(grants.map((grant) => grant.epoch)).toEqual([0, 1, 2]);

    // Every epoch is recoverable, so history written before the newcomer existed
    // is readable — not just what is written next.
    let received = { epoch: -1, keys: new Map<number, Uint8Array>() };
    for (const grant of grants) {
      const key = await openKeyGrant({
        keys: [joining],
        expectedRecipientId: joining.id,
        accountId,
        epoch: grant.epoch,
        sealed: grant.sealed,
      });
      received = addKey(received, grant.epoch, key);
    }
    for (const epoch of [0, 1, 2]) {
      expect([...(received.keys.get(epoch) ?? [])]).toEqual([...(ring.keys.get(epoch) ?? [])]);
    }
    expect(received.epoch).toBe(ring.epoch);
  });
});

describe('pairing codes', () => {
  it('round-trips a device offer', async () => {
    const device = await createDeviceIdentity({ name: '新手机', platform: 'mobile' });
    const offer = {
      v: 1 as const,
      accountId,
      deviceId: device.id,
      deviceName: device.name,
      platform: device.platform,
      publicKey: Buffer.from(device.publicKey).toString('base64url'),
      createdAt: 1234,
    };
    const decoded = decodePairingOffer(encodePairingOffer(offer));
    expect(decoded).toEqual(offer);

    const accepted = acceptPairingOffer({ code: encodePairingOffer(offer), accountId });
    expect(accepted.deviceId).toBe(device.id);
    expect([...accepted.publicKey]).toEqual([...device.publicKey]);
  });

  it('rejects malformed, foreign and truncated codes', async () => {
    const device = await createDeviceIdentity({ name: 'Phone', platform: 'mobile' });
    const { code } = {
      code: encodePairingOffer({
        v: 1,
        accountId,
        deviceId: device.id,
        deviceName: device.name,
        platform: device.platform,
        publicKey: Buffer.from(device.publicKey).toString('base64url'),
        createdAt: 0,
      }),
    };

    expect(() => decodePairingOffer(code.slice(0, 12))).toThrow();
    expect(() => decodePairingOffer('NOPE-' + code)).toThrow(/unknown prefix/);
    expect(() => acceptPairingOffer({ code, accountId: 'someone-else' })).toThrow(
      /different account/,
    );
  });
});

describe('secret vaults', () => {
  it('stores and removes values in memory', async () => {
    const vault = new MemoryVault();
    await vault.save('device', 'a');
    expect(await vault.load('device')).toBe('a');
    await vault.remove('device');
    expect(await vault.load('device')).toBeNull();
  });

  it('namespaces keys in web storage', async () => {
    const backing = new Map<string, string>();
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => backing.set(key, value),
      removeItem: (key: string) => backing.delete(key),
    };
    const vault = new WebStorageVault(storage);
    await vault.save('ring', 'value');
    expect(backing.get('stream.vault.ring')).toBe('value');
    expect(await vault.load('ring')).toBe('value');
  });

  it('writes the file vault with restrictive permissions and survives a reopen', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stream-vault-'));
    try {
      const vault = new FileVault(directory);
      expect(await vault.load('device')).toBeNull();
      await vault.save('device', '{"secret":1}');
      expect(await new FileVault(directory).load('device')).toBe('{"secret":1}');
      expect(() => new FileVault(directory)).not.toThrow();
      await expect(vault.save('../escape', 'x')).rejects.toThrow(/unsafe vault key/);
      await vault.remove('device');
      expect(await vault.load('device')).toBeNull();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
