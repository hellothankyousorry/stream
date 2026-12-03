import { describe, expect, it } from 'vitest';
import {
  createRecoveryPhrase,
  deriveSpaceKey,
  fromBase64Url,
  generateDeviceKeyPair,
  generateSpaceKey,
  isValidPhrase,
  masterKeyFromPhrase,
  normalisePhrase,
  openSealed,
  phraseFromMasterKey,
  sealToDevice,
  sha256,
} from './index.js';
import { batchAad, blobAad, openBytes, openJson, sealBytes, sealJson } from './envelope.js';
import { blobAddress, equalBytes, sha256Hex } from './keys.js';
import { CryptoError } from './sodium.js';
import { toUtf8 } from './codec.js';

describe('device key pairs', () => {
  it('produces distinct 32-byte keys each time', async () => {
    const a = await generateDeviceKeyPair();
    const b = await generateDeviceKeyPair();
    expect(a.publicKey).toHaveLength(32);
    expect(a.secretKey).toHaveLength(32);
    expect([...a.publicKey]).not.toEqual([...b.publicKey]);
  });

  it('lets only the addressed device open a sealed payload', async () => {
    const alice = await generateDeviceKeyPair();
    const bob = await generateDeviceKeyPair();
    const sealed = await sealToDevice(bob.publicKey, 'space-key-material');

    expect(await openSealed(bob, sealed)).toEqual(toUtf8('space-key-material'));
    await expect(openSealed(alice, sealed)).rejects.toBeInstanceOf(CryptoError);
  });

  it('rejects a tampered sealed box instead of returning garbage', async () => {
    const device = await generateDeviceKeyPair();
    const sealed = await sealToDevice(device.publicKey, 'payload');
    sealed.set([(sealed[sealed.length - 1] ?? 0) ^ 0xff], sealed.length - 1);
    await expect(openSealed(device, sealed)).rejects.toBeInstanceOf(CryptoError);
  });
});

describe('space key derivation', () => {
  it('is deterministic for epoch 0 and independent of the phrase encoding', async () => {
    const { mnemonic, masterKey } = await createRecoveryPhrase();
    const restored = masterKeyFromPhrase(mnemonic);
    expect([...restored]).toEqual([...masterKey]);

    const first = await deriveSpaceKey(masterKey, 0);
    const second = await deriveSpaceKey(restored, 0);
    expect(await equalBytes(first, second)).toBe(true);
    expect(first).toHaveLength(32);
  });

  it('refuses epochs it cannot derive from the master key', async () => {
    const masterKey = await generateSpaceKey();
    await expect(deriveSpaceKey(masterKey, 1)).rejects.toThrow(/epoch 0/);
  });
});

describe('envelope', () => {
  const aad = batchAad({
    accountId: 'acct_1',
    deviceId: 'device_a',
    seqFrom: 1,
    seqTo: 9,
    epoch: 0,
  });

  it('round-trips a JSON payload', async () => {
    const key = await generateSpaceKey();
    const envelope = await sealJson(key, { ops: [{ field: 'title', value: '你好' }] }, aad, 0);
    expect(envelope.v).toBe(1);
    expect(envelope.epoch).toBe(0);
    expect(fromBase64Url(envelope.nonce)).toHaveLength(24);
    const opened = await openJson<{ ops: Array<{ field: string; value: string }> }>(
      key,
      envelope,
      aad,
    );
    expect(opened.ops[0]?.value).toBe('你好');
  });

  it('never repeats a nonce', async () => {
    const key = await generateSpaceKey();
    const nonces = new Set<string>();
    for (let index = 0; index < 50; index += 1) {
      const envelope = await sealJson(key, { index }, aad, 0);
      nonces.add(envelope.nonce);
    }
    expect(nonces.size).toBe(50);
  });

  it('fails when the routing metadata is changed (AAD binding)', async () => {
    const key = await generateSpaceKey();
    const envelope = await sealJson(key, { secret: true }, aad, 0);
    const moved = batchAad({
      accountId: 'acct_1',
      deviceId: 'device_b',
      seqFrom: 1,
      seqTo: 9,
      epoch: 0,
    });
    await expect(openBytes(key, envelope, moved)).rejects.toMatchObject({ code: 'decrypt-failed' });
  });

  it('fails with the wrong key and on a flipped ciphertext bit', async () => {
    const key = await generateSpaceKey();
    const other = await generateSpaceKey();
    const envelope = await sealJson(key, { secret: true }, aad, 0);

    await expect(openBytes(other, envelope, aad)).rejects.toMatchObject({
      code: 'decrypt-failed',
    });

    const bytes = fromBase64Url(envelope.ciphertext);
    bytes.set([(bytes[3] ?? 0) ^ 0x01], 3);
    const tampered = {
      ...envelope,
      ciphertext: Buffer.from(bytes).toString('base64url'),
    };
    await expect(openBytes(key, tampered, aad)).rejects.toMatchObject({ code: 'decrypt-failed' });
  });

  it('rejects unknown envelope versions rather than guessing', async () => {
    const key = await generateSpaceKey();
    const envelope = await sealBytes(key, toUtf8('x'), aad, 0);
    await expect(openBytes(key, { ...envelope, v: 2 as unknown as 1 }, aad)).rejects.toThrow(
      /unsupported envelope version/,
    );
  });
});

describe('attachment addressing', () => {
  it('is deterministic per space and unlinkable across spaces', async () => {
    const content = toUtf8('a shared PDF');
    const hash = await sha256(content);
    const spaceA = await generateSpaceKey();
    const spaceB = await generateSpaceKey();

    const addressA = await blobAddress(spaceA, hash);
    expect(await blobAddress(spaceA, hash)).toBe(addressA);
    expect(await blobAddress(spaceB, hash)).not.toBe(addressA);
    // The address must not contain the raw digest, otherwise the service could
    // correlate uploads with files it already knows.
    expect(addressA).not.toContain(Buffer.from(hash).toString('base64url').slice(0, 12));
    expect(blobAad({ accountId: 'a', address: addressA })).toContain(addressA);
  });
});

describe('hashing', () => {
  it('matches the known SHA-256 vector for the empty string', async () => {
    expect(await sha256Hex(new Uint8Array([]))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});

describe('recovery phrase', () => {
  it('is 24 words and restores the exact master key', async () => {
    const { mnemonic, masterKey } = await createRecoveryPhrase();
    expect(mnemonic.split(' ')).toHaveLength(24);
    expect(isValidPhrase(mnemonic)).toBe(true);
    expect([...masterKeyFromPhrase(mnemonic)]).toEqual([...masterKey]);
    expect(phraseFromMasterKey(masterKey)).toBe(mnemonic);
  });

  it('tolerates messy pasting', async () => {
    const { mnemonic } = await createRecoveryPhrase();
    const messy = `  ${mnemonic.toUpperCase().split(' ').join('   ')}\n`;
    expect(isValidPhrase(messy)).toBe(true);
    expect(normalisePhrase(messy)).toBe(mnemonic);
  });

  it('rejects a wrong word and a broken checksum', async () => {
    const { mnemonic } = await createRecoveryPhrase();
    const words = mnemonic.split(' ');
    words[5] = 'notaword';
    expect(isValidPhrase(words.join(' '))).toBe(false);
    expect(() => masterKeyFromPhrase(words.join(' '))).toThrow(CryptoError);

    const broken = mnemonic.split(' ');
    broken[23] = broken[23] === 'abandon' ? 'ability' : 'abandon';
    expect(isValidPhrase(broken.join(' '))).toBe(false);
  });
});
