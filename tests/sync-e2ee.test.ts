/**
 * End-to-end sync scenarios.
 *
 * Every assertion below runs against a real HTTP listener, a real SQLite file and
 * the real passkey verifier. Local writes go through the actual `SqlStore`
 * (SQLite + op log), get encrypted by `E2eeTransport`, cross the network as
 * ciphertext, and are merged on the other device by the same code path a local
 * write uses.
 *
 * The only simulated component is the authenticator (see
 * `support/software-authenticator.ts`) — a browser ceremony in Chrome is listed
 * as unverified in docs/PROJECT_STATUS.md.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlobIntegrityError } from '@stream/sync/blobs';
import { SyncHttpError } from '@stream/sync/service';
import { createRecoveryPhrase, sha256Hex } from '@stream/crypto';
import type { RunningSyncServer } from '@stream/sync-server';
import {
  cleanup,
  createAccount,
  createDevice,
  freePort,
  joinDevice,
  makeTempDatabase,
  passkeyLogin,
  post,
  startServer,
  syncAll,
  type AccountSetup,
  type TestDevice,
} from './support/test-server.js';

const USER_NAME = 'owner';

let origin: string;
let port: number;
let databaseFile: string;
let tempDirectory: string;
let server: RunningSyncServer;

let laptop: TestDevice;
let phone: TestDevice;
let account: AccountSetup;

async function boot(): Promise<void> {
  server = await startServer({ port, database: databaseFile, origin });
}

describe('sync service end to end', () => {
  beforeAll(async () => {
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    const temp = await makeTempDatabase();
    tempDirectory = temp.directory;
    databaseFile = temp.database;
    await boot();

    laptop = await createDevice(origin, 'Laptop');
    account = await createAccount(laptop, origin, USER_NAME);
    phone = await createDevice(origin, 'Phone');
  }, 60_000);

  afterAll(async () => {
    await server.close();
    laptop.store.close();
    phone.store.close();
    await cleanup(tempDirectory);
  });

  it('rejects a caller that never authenticated', async () => {
    // A device that has not joined cannot even start a round.
    await expect(phone.client.syncNow(phone.store)).rejects.toThrow(/no account/);

    // And the service refuses a made-up token outright.
    const response = await fetch(`${origin}/v1/sync/handshake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer not-a-token' },
      body: JSON.stringify({ clocks: {} }),
    });
    expect(response.status).toBe(401);
  });

  it('registers a device against an account session', async () => {
    const devices = await laptop.client.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0]?.deviceId).toBe(laptop.id);
    expect(devices[0]?.revokedAt).toBeNull();
  });

  it('delivers the space key to a joining device without the service learning it', async () => {
    await joinDevice(laptop, phone);

    expect(phone.client.keyEpoch).toBe(0);
    // Both devices must hold the same epoch-0 key. It is derived from the
    // recovery phrase, so an equal key proves the grant round-tripped intact.
    expect(phone.client.keyRing?.keys.get(0)).toEqual(laptop.client.keyRing?.keys.get(0));

    // The service stores no plaintext, and no unwrapped key material.
    const accountId = account.accountId;
    const stored = server.db.dumpCiphertexts(accountId);
    expect(stored.length).toBeGreaterThan(0);
    const keyBytes = laptop.client.keyRing!.keys.get(0)!;
    expect(stored).not.toContain(Buffer.from(keyBytes).toString('base64url'));
  });

  it('converges edits made offline on both devices', async () => {
    const note = await laptop.store.createNote({ title: '离线笔记', text: '只在笔记本上写' });
    const second = await phone.store.createNote({ title: '手机笔记', text: '只在手机上写' });

    // No network has been touched yet: both writes are purely local.
    expect((await laptop.store.listNotes()).map((entry) => entry.note.text)).toContain(
      '只在笔记本上写',
    );

    await syncAll([laptop, phone]);

    for (const device of [laptop, phone]) {
      const texts = (await device.store.listNotes()).map((entry) => entry.note.text);
      expect(texts).toContain('只在笔记本上写');
      expect(texts).toContain('只在手机上写');
      expect(await device.store.getNode(note.node.id)).not.toBeNull();
      expect(await device.store.getNode(second.node.id)).not.toBeNull();
    }
  });

  it('resolves a same-field conflict identically on both devices', async () => {
    const note = await laptop.store.createNote({ title: '并发', text: 'base' });
    await syncAll([laptop, phone]);

    await laptop.store.updateNote(note.node.id, { text: '笔记本的版本' });
    await phone.store.updateNote(note.node.id, { text: '手机的版本' });

    await syncAll([laptop, phone]);
    // A third round makes sure neither side is still pushing a stale value.
    await syncAll([laptop, phone]);

    const laptopText = (await laptop.store.listNotes()).find(
      (entry) => entry.node.id === note.node.id,
    )?.note.text;
    const phoneText = (await phone.store.listNotes()).find(
      (entry) => entry.node.id === note.node.id,
    )?.note.text;

    expect(laptopText).toBe(phoneText);
    expect(['笔记本的版本', '手机的版本']).toContain(laptopText);
  });

  it('propagates a deletion and does not resurrect it', async () => {
    const note = await laptop.store.createNote({ title: '将删除', text: '再见' });
    await syncAll([laptop, phone]);
    expect(await phone.store.getNode(note.node.id)).not.toBeNull();

    await laptop.store.deleteNode(note.node.id);
    await syncAll([laptop, phone]);

    expect(await laptop.store.getNode(note.node.id)).toBeNull();
    expect(await phone.store.getNode(note.node.id)).toBeNull();

    // A stale edit from the other device must not bring it back.
    await phone.store.updateNote(note.node.id, { text: '迟到的编辑' });
    await syncAll([laptop, phone]);
    expect(await laptop.store.getNode(note.node.id)).toBeNull();
  });

  it('survives a duplicate upload and refuses overlapping sequence ranges', async () => {
    const before = await laptop.store.stats();
    const profile = await laptop.client.describe();
    expect(profile.accountId).toBe(account.accountId);

    // Syncing twice with no new local writes must not create new batches.
    const batchesBefore = server.db.countBatches(account.accountId);
    await laptop.client.syncNow(laptop.store);
    await laptop.client.syncNow(laptop.store);
    expect(server.db.countBatches(account.accountId)).toBe(batchesBefore);
    expect((await laptop.store.stats()).ops).toBe(before.ops);

    // A hand-rolled batch claiming an already used range is refused, not merged.
    const response = await post<{ rejected: number; rejections: Array<{ reason: string }> }>(
      `${origin}/v1/sync/exchange`,
      {
        clocks: laptop.store.vectorClock(),
        batches: [
          {
            id: 'b_forged_1_1',
            seqFrom: 1,
            seqTo: 1,
            epoch: 0,
            nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            ciphertext: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
          },
        ],
      },
      await deviceToken(laptop),
    );
    expect(response.rejected).toBe(1);
    expect(response.rejections[0]?.reason).toMatch(/sequence range/);
  });

  it('syncs attachments with integrity verification', async () => {
    const bytes = new TextEncoder().encode('attachment payload for the phone');
    const blobs = laptop.client.blobs();
    const uploaded = await blobs.upload(bytes);
    expect(uploaded.size).toBe(bytes.length);
    expect(uploaded.epoch).toBe(0);

    const digest = await sha256Hex(bytes);
    const downloaded = await phone.client.blobs().download(uploaded.address, digest);
    expect(new TextDecoder().decode(downloaded)).toBe('attachment payload for the phone');

    // Uploading the same bytes again deduplicates instead of storing twice.
    const again = await laptop.client.blobs().upload(bytes);
    expect(again.deduplicated).toBe(true);
    expect(server.db.countBlobs(account.accountId)).toBe(1);

    // A wrong expected digest is a hard failure, never a silent pass.
    await expect(
      phone.client.blobs().download(uploaded.address, 'deadbeef'),
    ).rejects.toBeInstanceOf(BlobIntegrityError);
  });

  it('rejects a device token once the device is revoked and rotates the key', async () => {
    // A third device joins so that rotation has someone to hand the key to.
    const tablet = await createDevice(origin, 'Tablet');
    await joinDevice(laptop, tablet);
    const tabletToken = await deviceToken(tablet);

    const phonesBefore = phone.client.keyEpoch;
    await laptop.client.revokeDevice(phone.id);

    // The revoked token is dead for every endpoint, and the service says *why*
    // (403, not 401) so a client can show "this device was revoked".
    await expect(
      fetch(`${origin}/v1/devices`, {
        headers: { authorization: `Bearer ${await deviceToken(phone)}` },
      }).then((response) => response.status),
    ).resolves.toBe(403);

    // The key rotated forward…
    expect(laptop.client.keyEpoch).toBe(phonesBefore + 1);
    // …and the surviving device picks up the new epoch on its next sync.
    expect(tablet.client.keyEpoch).toBe(phonesBefore);
    await tablet.client.syncNow(tablet.store);
    expect(tablet.client.keyEpoch).toBe(laptop.client.keyEpoch);
    // The revoked device cannot move ciphertext either, not just list devices.
    await expect(
      post(`${origin}/v1/sync/exchange`, { clocks: {}, batches: [] }, await deviceToken(phone)),
    ).rejects.toThrow(/403/);
    await expect(
      fetch(`${origin}/v1/sync/handshake`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tabletToken}`,
        },
        body: JSON.stringify({ clocks: {} }),
      }).then((response) => response.json()),
    ).resolves.toMatchObject({ keyEpoch: laptop.client.keyEpoch });
  });

  it('lets a device synchronise after picking up a rotated key', async () => {
    const reader = await createDevice(origin, 'Reader');
    // The reader joins *after* rotation, so it must receive the newest epoch.
    const { code } = await reader.client.createJoinCode();
    await laptop.client.approveJoinCode(code);
    await reader.client.claimJoinCode(code);
    await reader.client.claimKeyGrants();

    expect(reader.client.keyEpoch).toBe(laptop.client.keyEpoch);

    const note = await laptop.store.createNote({ title: '轮换后的数据', text: '新的空间密钥' });
    await laptop.client.syncNow(laptop.store);
    await reader.client.syncNow(reader.store);

    expect(await reader.store.getNode(note.node.id)).not.toBeNull();
    reader.store.close();
  });

  it('recovers the account from the recovery phrase on a fresh device', async () => {
    const restored = await createDevice(origin, 'Restored');
    const session = await passkeyLogin(origin, account.authenticator, USER_NAME);

    await restored.client.adoptAccount({
      accountId: session.accountId,
      recoveryPhrase: account.recoveryPhrase,
      sessionToken: session.token,
    });

    // Epoch 0 is derived from the phrase, later epochs arrive as grants sealed to
    // the recovery key — no other device has to be online for this to work.
    await restored.client.claimKeyGrants();
    expect(restored.client.keyEpoch).toBe(laptop.client.keyEpoch);
    expect(restored.client.keyRing?.keys.get(1)).toEqual(laptop.client.keyRing?.keys.get(1));

    await restored.client.syncNow(restored.store);
    const titles = (await restored.store.listNotes()).map((entry) => entry.node.title);
    expect(titles).toContain('轮换后的数据');
    restored.store.close();
  });

  it('refuses the recovery phrase of a different account', async () => {
    const stranger = await createDevice(origin, 'Stranger');
    const otherPhrase = await createRecoveryPhrase();
    const session = await passkeyLogin(origin, account.authenticator, USER_NAME);

    await stranger.client.adoptAccount({
      accountId: session.accountId,
      recoveryPhrase: otherPhrase.mnemonic,
      sessionToken: session.token,
    });
    // A different phrase yields a different epoch-0 key, so it cannot open any
    // of the account's grants.
    expect(await stranger.client.claimKeyGrants()).toBe(0);
    expect(stranger.client.keyEpoch).toBe(0);
    expect(stranger.client.keyRing?.keys.get(0)).not.toEqual(laptop.client.keyRing?.keys.get(0));
    stranger.store.close();
  });

  it('keeps working locally while the service is down and drains afterwards', async () => {
    const outline = await laptop.store.createNote({ title: '断网记录', text: '服务不可用时写入' });
    await syncAll([laptop]);

    await server.close();
    await expect(laptop.client.syncNow(laptop.store)).rejects.toBeInstanceOf(SyncHttpError);

    // Local writes are unaffected: the network is not in the write path.
    const offlineNote = await laptop.store.createNote({ title: '离线新增', text: '仍然写入成功' });
    expect(await laptop.store.getNode(offlineNote.node.id)).not.toBeNull();
    expect(await laptop.store.getNode(outline.node.id)).not.toBeNull();

    await boot();

    // The same device token still works after a service restart (persisted DB),
    // and the backlog is delivered.
    const before = await laptop.store.stats();
    await laptop.client.syncNow(laptop.store);
    expect((await laptop.store.stats()).ops).toBe(before.ops);

    const tablet = await createDevice(origin, 'AfterRestart');
    const { code } = await tablet.client.createJoinCode();
    await laptop.client.approveJoinCode(code);
    await tablet.client.claimJoinCode(code);
    await tablet.client.claimKeyGrants();
    await tablet.client.syncNow(tablet.store);
    const titles = (await tablet.store.listNotes()).map((entry) => entry.node.title);
    expect(titles).toContain('离线新增');
    tablet.store.close();
  });

  it('never stores readable content for any of it', async () => {
    const stored = server.db.dumpCiphertexts(account.accountId);
    for (const needle of ['离线新增', '断网记录', '轮换后的数据', '并发', 'attachment payload']) {
      expect(stored).not.toContain(needle);
    }
    // And the account's rows hold no key material either.
    expect(stored).not.toContain(
      Buffer.from(laptop.client.keyRing!.keys.get(1)!).toString('base64'),
    );
  });
});

/** Reads this device's token out of its persisted state. */
async function deviceToken(device: TestDevice): Promise<string> {
  const raw = await device.vault.load('identity.state');
  if (!raw) throw new Error('device is not enrolled');
  const state = JSON.parse(raw) as { deviceToken: string };
  return state.deviceToken;
}
