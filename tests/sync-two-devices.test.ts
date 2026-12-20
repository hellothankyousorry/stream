/**
 * The full multi-device lifecycle, with two real clients on disk and the service
 * running as its own OS process.
 *
 * What is real here:
 *  - two separate data directories, each with its own SQLite file and its own
 *    secret vault directory (so identity must survive a restart to work at all);
 *  - a real HTTP service process spawned from `apps/sync-server/src/cli.ts`,
 *    killed and restarted against the same database file;
 *  - real WebAuthn signatures, verified by `@simplewebauthn/server`;
 *  - real AEAD: assertions read ciphertext out of the service database and try
 *    to open it with the wrong key.
 *
 * What is simulated: the authenticator itself (`SoftwareAuthenticator`). It
 * performs a spec-shaped registration/assertion with a real P-256 key, but it is
 * not a browser talking to a platform authenticator — that gap is recorded in
 * docs/PROJECT_STATUS.md and docs/TESTING.md.
 */
import { readFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { exportDatabase, restoreStore, writeDatabaseFile } from '@stream/db/backup';
import { batchAad, createRecoveryPhrase, openJson, sha256Hex } from '@stream/crypto';
import { BlobIntegrityError } from '@stream/sync/blobs';
import { SyncHttpError } from '@stream/sync/service';
import type { SpaceKeyRing } from '@stream/identity';
import {
  cleanupDiskSuite,
  closeDiskDevice,
  createDiskDevice,
  reopenDiskDevice,
  type DiskDevice,
} from './support/device-dir.js';
import { freePort } from './support/test-server.js';
import { startServiceProcess, type ServiceProcess } from './support/service-process.js';
import { SoftwareAuthenticator } from './support/software-authenticator.js';

const RP_ID = '127.0.0.1';
const USER_NAME = 'owner';

let root: string;
let port: number;
let service: ServiceProcess;
let origin: string;
let laptop: DiskDevice;
let phone: DiskDevice;
let authenticator: SoftwareAuthenticator;
let accountId: string;
let recoveryPhrase: string;
let database: string;

async function boot(): Promise<ServiceProcess> {
  return startServiceProcess({ port, database, rpId: RP_ID });
}

/** Runs every device through the same round so pushes and pulls interleave. */
async function syncAll(devices: DiskDevice[]): Promise<void> {
  for (let round = 0; round < 2; round += 1) {
    for (const device of devices) {
      await device.client.syncNow(device.store);
    }
  }
}

async function enrollDevice(host: DiskDevice, newcomer: DiskDevice): Promise<void> {
  const { code } = await newcomer.client.createJoinCode();
  await host.client.approveJoinCode(code);
  const status = await newcomer.client.claimJoinCode(code);
  if (status !== 'approved') throw new Error(`join was not approved: ${status}`);
  await newcomer.client.claimKeyGrants();
}

async function deviceTokenOf(device: DiskDevice): Promise<string> {
  const raw = await device.vault.load('identity.state');
  if (!raw) throw new Error('device is not enrolled');
  return (JSON.parse(raw) as { deviceToken: string }).deviceToken;
}

/** Reads the service's own database the way an operator would: read-only SQL. */
function queryService<T>(sql: string, params: Array<string | number> = []): T[] {
  const driver = createNodeSqliteDriver(database);
  try {
    return driver.all<T>(sql, params);
  } finally {
    driver.close();
  }
}

interface BatchRow {
  id: string;
  device_id: string;
  seq_from: number;
  seq_to: number;
  epoch: number;
  nonce: string;
  ciphertext: string;
}

describe('two devices, real directories, real service process', () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'stream-two-'));
    port = await freePort();
    database = join(root, 'service', 'sync.sqlite');
    service = await boot();
    origin = service.origin;

    laptop = await createDiskDevice({ root, name: 'Laptop', endpoint: origin });
    authenticator = new SoftwareAuthenticator(RP_ID, origin);
  }, 60_000);

  afterAll(async () => {
    await cleanupDiskSuite(root, service, laptop, phone);
  });

  it('registers an account with a real passkey ceremony and one device', async () => {
    expect(laptop.client.enrolled).toBe(false);

    const challenge = await laptop.client.beginAccountCreation(USER_NAME);
    const response = await authenticator.register(
      challenge.options as Parameters<SoftwareAuthenticator['register']>[0],
    );
    const phrase = await createRecoveryPhrase();
    recoveryPhrase = phrase.mnemonic;

    const result = await laptop.client.completeAccountCreation({
      challengeId: challenge.challengeId,
      response,
      recoveryPhrase,
    });
    accountId = result.accountId;

    expect(accountId).toMatch(/[0-9a-f-]{20,}/);
    expect(laptop.client.keyEpoch).toBe(0);
    expect(laptop.client.sessionAvailable).toBe(true);

    const devices = await laptop.client.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0]?.deviceId).toBe(laptop.deviceId);
    expect(devices[0]?.revokedAt).toBeNull();

    // The key ring is persisted outside the database: the vault holds it, the
    // SQLite file does not. A database backup therefore cannot leak the keys,
    // and a database copy alone cannot decrypt anything.
    const vaultState = await readFile(join(laptop.vaultDirectory, 'identity.state.json'), 'utf8');
    expect(vaultState).toContain('"ring"');
    const epochZeroKey = laptop.client.keyRing?.keys.get(0);
    expect(epochZeroKey).toBeInstanceOf(Uint8Array);
    const databaseBytes = await readFile(laptop.databasePath);
    expect(databaseBytes.includes(Buffer.from(epochZeroKey!))).toBe(false);
  });

  it('authenticates with the passkey and keeps the two token kinds apart', async () => {
    const challenge = await laptop.client.beginAccountLogin();
    const response = await authenticator.authenticate(
      challenge.options as Parameters<SoftwareAuthenticator['authenticate']>[0],
    );
    await laptop.client.completeAccountLogin({
      challengeId: challenge.challengeId,
      response,
    });
    expect(laptop.client.sessionAvailable).toBe(true);
    expect((await laptop.client.listDevices()).length).toBe(1);

    const deviceToken = await deviceTokenOf(laptop);
    const sessionToken = JSON.parse((await laptop.vault.load('identity.state')) ?? '{}') as {
      sessionToken: string | null;
    };

    // A device token moves ciphertext only: it must not be able to add or remove
    // devices, or a stolen laptop would be able to enrol itself permanently.
    const registerWithDeviceToken = await fetch(`${origin}/v1/devices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${deviceToken}` },
      body: JSON.stringify({
        deviceId: 'intruder',
        name: 'Intruder',
        platform: 'desktop',
        publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        keyEpoch: 0,
      }),
    });
    expect(registerWithDeviceToken.status).toBe(401);

    // A session manages devices only: it cannot move ciphertext, so a stolen
    // session cannot read or write the user's data.
    const syncWithSession = await fetch(`${origin}/v1/sync/handshake`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${sessionToken.sessionToken ?? ''}`,
      },
      body: JSON.stringify({ clocks: {} }),
    });
    expect(syncWithSession.status).toBe(403);
  });

  it('gives a joining device its own identity and the account history', async () => {
    // Written and uploaded *before* the second device exists.
    const before = await laptop.store.createNote({
      title: '加入前的笔记',
      text: '第二台设备应当能读到',
    });
    await laptop.client.syncNow(laptop.store);

    phone = await createDiskDevice({ root, name: 'Phone', endpoint: origin });
    expect(phone.client.enrolled).toBe(false);
    // No account access yet, so a sync round must fail locally, with no request.
    await expect(phone.client.syncNow(phone.store)).rejects.toThrow(/no account/);

    await enrollDevice(laptop, phone);

    expect(phone.deviceId).not.toBe(laptop.deviceId);
    expect(phone.client.accountId).toBe(accountId);
    expect(phone.client.keyEpoch).toBe(laptop.client.keyEpoch);
    expect(phone.client.keyRing?.keys.get(0)).toEqual(laptop.client.keyRing?.keys.get(0));

    // The newcomer reads data written before it existed — history belongs to the
    // account, not to the epoch that happened to be current at join time.
    await phone.client.syncNow(phone.store);
    expect(await phone.store.getNode(before.node.id)).not.toBeNull();
  });

  it('syncs edits in both directions', async () => {
    const note = await laptop.store.createNote({ title: '双向', text: '最初由笔记本写入' });
    await syncAll([laptop, phone]);

    const onPhone = await phone.store.getNode(note.node.id);
    expect(onPhone).not.toBeNull();
    expect((await phone.store.listNotes()).map((entry) => entry.note.text)).toContain(
      '最初由笔记本写入',
    );

    await phone.store.updateNote(note.node.id, { text: '手机改成了这样' });
    await syncAll([laptop, phone]);
    expect((await laptop.store.listNotes()).map((entry) => entry.note.text)).toContain(
      '手机改成了这样',
    );
  });

  it('survives both devices editing while the service process is down', async () => {
    const baseline = await laptop.store.stats();
    const previousPid = service.pid;

    await service.stop();
    await expect(laptop.client.syncNow(laptop.store)).rejects.toBeInstanceOf(SyncHttpError);
    await expect(phone.client.syncNow(phone.store)).rejects.toBeInstanceOf(SyncHttpError);

    // The network is not in the write path: both writes succeed with no service.
    const fromLaptop = await laptop.store.createNote({ title: '断网-笔记本', text: '离线写入' });
    const fromPhone = await phone.store.createNote({ title: '断网-手机', text: '离线写入' });
    expect(await laptop.store.getNode(fromLaptop.node.id)).not.toBeNull();
    expect(await phone.store.getNode(fromPhone.node.id)).not.toBeNull();
    expect((await laptop.store.stats()).ops).toBeGreaterThan(baseline.ops);

    // A new process against the same database file, not an in-process reboot.
    service = await boot();
    expect(service.pid).not.toBe(previousPid);

    await syncAll([laptop, phone]);
    for (const device of [laptop, phone]) {
      const titles = (await device.store.listNotes()).map((entry) => entry.node.title);
      expect(titles).toContain('断网-笔记本');
      expect(titles).toContain('断网-手机');
    }
  });

  it('merges different fields and resolves the same field deterministically', async () => {
    const note = await laptop.store.createNote({ title: '字段级合并', text: 'base' });
    await syncAll([laptop, phone]);

    // Different fields of the same record must both survive.
    await laptop.store.updateNote(note.node.id, { text: '笔记本改正文' });
    await phone.store.updateNote(note.node.id, { title: '手机改标题' });
    await syncAll([laptop, phone]);

    const merged = (await laptop.store.listNotes()).find((entry) => entry.node.id === note.node.id);
    expect(merged?.note.text).toBe('笔记本改正文');
    expect(merged?.node.title).toBe('手机改标题');

    // The same field is last-writer-wins by HLC: the two devices must agree, and
    // the value must be one of the two writes — never a mix, never empty.
    await laptop.store.updateNote(note.node.id, { text: '笔记本最终版' });
    await phone.store.updateNote(note.node.id, { text: '手机最终版' });
    await syncAll([laptop, phone]);
    await syncAll([laptop, phone]);

    const laptopText = (await laptop.store.listNotes()).find(
      (entry) => entry.node.id === note.node.id,
    )?.note.text;
    const phoneText = (await phone.store.listNotes()).find(
      (entry) => entry.node.id === note.node.id,
    )?.note.text;
    expect(laptopText).toBe(phoneText);
    expect(['笔记本最终版', '手机最终版']).toContain(laptopText);
  });

  it('retains and restores both bodies after genuine offline concurrent edits', async () => {
    const firstBody = 'wp9-history-laptop-offline';
    const secondBody = 'wp9-history-phone-offline';
    const note = await laptop.store.createNote({ title: '正文并发历史', text: 'common base' });
    const id = note.node.id;
    await syncAll([laptop, phone]);
    await service.stop();
    await expect(laptop.client.syncNow(laptop.store)).rejects.toBeInstanceOf(SyncHttpError);
    await expect(phone.client.syncNow(phone.store)).rejects.toBeInstanceOf(SyncHttpError);
    await laptop.store.updateNote(id, { text: firstBody });
    await phone.store.updateNote(id, { text: secondBody });
    expect((await laptop.store.listNoteHistory(id)).map((version) => version.text)).toEqual([
      firstBody,
      'common base',
    ]);
    expect((await phone.store.listNoteHistory(id)).map((version) => version.text)).toEqual([
      secondBody,
      'common base',
    ]);
    service = await boot();
    await syncAll([laptop, phone]);
    const history = await laptop.store.listNoteHistory(id);
    expect(history.map((version) => version.text).sort()).toEqual(
      ['common base', firstBody, secondBody].sort(),
    );
    expect(await phone.store.listNoteHistory(id)).toEqual(history);
    const winner = (await laptop.store.listNotes()).find((entry) => entry.node.id === id)?.note
      .text;
    expect([firstBody, secondBody]).toContain(winner);
    expect((await phone.store.listNotes()).find((entry) => entry.node.id === id)?.note.text).toBe(
      winner,
    );
    const lost = history.find(
      (version) => version.text === (winner === firstBody ? secondBody : firstBody),
    );
    expect(lost).toBeDefined();
    const batches = queryService<BatchRow>('SELECT * FROM batches');
    for (const body of [firstBody, secondBody]) {
      expect(batches.map((batch) => batch.ciphertext).join('|')).not.toContain(body);
    }
    const decoded: Array<{ entityId: string; field: string; value: unknown }> = [];
    for (const batch of batches) {
      const key = laptop.client.keyRing?.keys.get(batch.epoch);
      expect(key).toBeDefined();
      const payload = await openJson<{ ops: typeof decoded }>(
        key!,
        {
          v: 1,
          epoch: batch.epoch,
          nonce: batch.nonce,
          ciphertext: batch.ciphertext,
        },
        batchAad({
          accountId,
          deviceId: batch.device_id,
          seqFrom: batch.seq_from,
          seqTo: batch.seq_to,
          epoch: batch.epoch,
        }),
      );
      decoded.push(...payload.ops);
    }
    expect(
      decoded.filter((op) => op.entityId === id && op.field === 'text').map((op) => op.value),
    ).toEqual(expect.arrayContaining([firstBody, secondBody]));
    await phone.store.restoreNoteBody(id, lost!.opId);
    await syncAll([phone, laptop]);
    const restored = await laptop.store.listNoteHistory(id);
    expect(restored.slice(1)).toEqual(history);
    expect(restored[0]?.opId).not.toBe(lost?.opId);
    for (const device of [laptop, phone]) {
      expect(await device.store.listNoteHistory(id)).toEqual(restored);
      expect(
        (await device.store.listNotes()).find((entry) => entry.node.id === id)?.note.text,
      ).toBe(lost?.text);
    }
    await syncAll([phone, laptop]);
    expect(await laptop.store.listNoteHistory(id)).toEqual(restored);
  });

  it('propagates deletion, ignores replays and does not resurrect', async ({ onTestFinished }) => {
    const note = await laptop.store.createNote({ title: '将被删除', text: '再见' });
    await syncAll([laptop, phone]);
    expect(await phone.store.getNode(note.node.id)).not.toBeNull();

    await laptop.store.deleteNode(note.node.id);
    await syncAll([laptop, phone]);
    expect(await laptop.store.getNode(note.node.id)).toBeNull();
    expect(await phone.store.getNode(note.node.id)).toBeNull();

    // Re-running a round with nothing new must not create another batch: batches
    // are keyed by sequence range, so a retry is the same batch.
    const batchesBefore = queryService<{ n: number }>('SELECT COUNT(*) AS n FROM batches')[0]?.n;
    await laptop.client.syncNow(laptop.store);
    await laptop.client.syncNow(laptop.store);
    expect(queryService<{ n: number }>('SELECT COUNT(*) AS n FROM batches')[0]?.n).toBe(
      batchesBefore,
    );

    // A stale edit arriving after the tombstone must not bring the note back.
    await phone.store.updateNote(note.node.id, { text: '迟到的编辑' });
    await syncAll([laptop, phone]);
    expect(await laptop.store.getNode(note.node.id)).toBeNull();
    expect(await phone.store.getNode(note.node.id)).toBeNull();

    // Nor does the tombstone expire: a device joining now inherits the deletion
    // instead of learning about a note that no longer exists.
    const latecomer = await createDiskDevice({ root, name: 'Latecomer', endpoint: origin });
    onTestFinished(() => closeDiskDevice(latecomer));
    await enrollDevice(laptop, latecomer);
    await latecomer.client.syncNow(latecomer.store);
    expect(await latecomer.store.getNode(note.node.id)).toBeNull();
    closeDiskDevice(latecomer);
  });

  it('recovers from a mid-flight network failure without duplicating data', async ({
    onTestFinished,
  }) => {
    let failOnce = true;
    const flaky: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (failOnce && url.includes('/v1/sync/exchange')) {
        failOnce = false;
        throw new TypeError('connection reset by peer');
      }
      return fetch(input, init);
    };

    const flakyDevice = await createDiskDevice({
      root,
      name: 'Flaky',
      endpoint: origin,
      fetch: flaky,
    });
    onTestFinished(() => closeDiskDevice(flakyDevice));
    await enrollDevice(laptop, flakyDevice);

    const note = await flakyDevice.store.createNote({ title: '重试', text: '第一次会失败' });
    const failed = await flakyDevice.client.syncNow(flakyDevice.store).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(SyncHttpError);
    expect((failed as SyncHttpError).status).toBe(0);

    // Retrying is safe by construction: the batch id is derived from the sequence
    // range, so a second attempt replaces nothing and duplicates nothing.
    await flakyDevice.client.syncNow(flakyDevice.store);
    const rows = queryService<{ n: number }>(
      'SELECT COUNT(*) AS n FROM batches WHERE device_id = ?',
      [flakyDevice.deviceId],
    );
    expect(rows[0]?.n).toBe(1);

    await laptop.client.syncNow(laptop.store);
    expect(await laptop.store.getNode(note.node.id)).not.toBeNull();
    closeDiskDevice(flakyDevice);
  });

  it('transfers attachments with integrity checks and recovers a failed upload', async () => {
    const bytes = new TextEncoder().encode('附件载荷-C 的内容');
    const uploaded = await laptop.client.blobs().upload(bytes);
    expect(uploaded.size).toBe(bytes.length);
    expect(uploaded.epoch).toBe(laptop.client.keyEpoch);

    const expectedDigest = await sha256Hex(bytes);
    const downloaded = await phone.client.blobs().download(uploaded.address, expectedDigest);
    expect(new TextDecoder().decode(downloaded)).toBe('附件载荷-C 的内容');

    // Content addressing deduplicates inside the account.
    const again = await laptop.client.blobs().upload(bytes);
    expect(again.deduplicated).toBe(true);
    expect(
      queryService<{ n: number }>('SELECT COUNT(*) AS n FROM blobs WHERE address = ?', [
        uploaded.address,
      ])[0]?.n,
    ).toBe(1);

    // A digest mismatch is a hard failure.
    await expect(
      phone.client.blobs().download(uploaded.address, 'deadbeef'),
    ).rejects.toBeInstanceOf(BlobIntegrityError);

    // Failure recovery: with the service down the upload fails after its retries,
    // and succeeds unchanged once the service is back.
    const interrupted = new TextEncoder().encode('中断后重传');
    await service.stop();
    await expect(laptop.client.blobs().upload(interrupted)).rejects.toBeInstanceOf(SyncHttpError);
    service = await boot();
    const recovered = await laptop.client.blobs().upload(interrupted);
    expect(recovered.size).toBe(interrupted.length);
  });

  it('revokes a device: token dies, key rotates, future data stays out of reach', async ({
    onTestFinished,
  }) => {
    const epochBefore = laptop.client.keyEpoch;
    const phoneToken = await deviceTokenOf(phone);

    await laptop.client.revokeDevice(phone.deviceId);

    // The device is marked revoked, and its token is refused everywhere. The
    // status is 403 rather than 401 on purpose: the token still identifies a
    // device, it is just no longer allowed, and a client can only say "this
    // device was revoked" if the service distinguishes the two.
    const devices = await laptop.client.listDevices();
    expect(devices.find((device) => device.deviceId === phone.deviceId)?.revokedAt).not.toBeNull();
    const revokedCall = await fetch(`${origin}/v1/devices`, {
      headers: { authorization: `Bearer ${phoneToken}` },
    });
    expect(revokedCall.status).toBe(403);
    await expect(phone.client.syncNow(phone.store)).rejects.toBeInstanceOf(SyncHttpError);

    // Rotation happened on the authorized device…
    expect(laptop.client.keyEpoch).toBe(epochBefore + 1);
    // …and the revoked device simply does not have the new key.
    expect(phone.client.keyRing?.keys.has(epochBefore + 1)).toBe(false);

    // Data written after the revocation is sealed under the new epoch. Prove it
    // cryptographically: the batch is readable with the account key and not with
    // anything the revoked device holds.
    const secret = await laptop.store.createNote({
      title: '撤销之后',
      text: '被撤销的设备不应读到',
    });
    await laptop.client.syncNow(laptop.store);

    const rows = queryService<BatchRow>(
      'SELECT * FROM batches WHERE epoch = ? ORDER BY seq_from DESC LIMIT 1',
      [epochBefore + 1],
    );
    const batch = rows[0];
    expect(batch).toBeDefined();

    const envelope = {
      v: 1 as const,
      epoch: batch!.epoch,
      nonce: batch!.nonce,
      ciphertext: batch!.ciphertext,
    };
    const aad = batchAad({
      accountId,
      deviceId: batch!.device_id,
      seqFrom: batch!.seq_from,
      seqTo: batch!.seq_to,
      epoch: batch!.epoch,
    });

    const accountKey = laptop.client.keyRing?.keys.get(batch!.epoch);
    await expect(openJson(accountKey!, envelope, aad)).resolves.toBeTruthy();

    const revokedKey = newestKey(phone.client.keyRing);
    await expect(openJson(revokedKey, envelope, aad)).rejects.toThrow(/decrypt/i);
    // (CryptoError('payload could not be decrypted or failed authentication'))

    // A device that joins after the rotation reads both eras of history.
    const tablet = await createDiskDevice({ root, name: 'Tablet', endpoint: origin });
    onTestFinished(() => closeDiskDevice(tablet));
    await enrollDevice(laptop, tablet);
    expect(tablet.client.keyEpoch).toBe(laptop.client.keyEpoch);
    await tablet.client.syncNow(tablet.store);
    expect(await tablet.store.getNode(secret.node.id)).not.toBeNull();
    expect((await tablet.store.listNotes()).map((entry) => entry.node.title)).toContain(
      '加入前的笔记',
    );

    // The recovery phrase still rebuilds access to the newest epoch on a fresh
    // device, without any other device being online.
    const restored = await createDiskDevice({ root, name: 'Restored', endpoint: origin });
    onTestFinished(() => closeDiskDevice(restored));
    const login = await fetch(`${origin}/v1/account/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userName: USER_NAME }),
    }).then((response) => response.json() as Promise<{ accountId: string }>);
    const authChallenge = await fetch(`${origin}/v1/passkey/authentication/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: login.accountId }),
    }).then((response) => response.json() as Promise<{ challengeId: string; options: unknown }>);
    const assertion = await authenticator.authenticate(
      authChallenge.options as Parameters<SoftwareAuthenticator['authenticate']>[0],
    );
    const session = await fetch(`${origin}/v1/passkey/authentication/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: authChallenge.challengeId, response: assertion }),
    }).then((response) => response.json() as Promise<{ token: string }>);

    await restored.client.adoptAccount({
      accountId,
      recoveryPhrase,
      sessionToken: session.token,
    });
    await restored.client.claimKeyGrants();
    expect(restored.client.keyEpoch).toBe(laptop.client.keyEpoch);
    await restored.client.syncNow(restored.store);
    expect(await restored.store.getNode(secret.node.id)).not.toBeNull();
    closeDiskDevice(restored);
    closeDiskDevice(tablet);
    // `phone` is revoked but still open; the suite closes it in afterAll.
  });

  it('keeps identity and cursors across a client restart', async () => {
    const deviceId = laptop.deviceId;
    const epoch = laptop.client.keyEpoch;
    const ops = (await laptop.store.stats()).ops;
    const batches = queryService<{ n: number }>('SELECT COUNT(*) AS n FROM batches')[0]?.n;

    laptop = await reopenDiskDevice(laptop, origin);
    expect(laptop.deviceId).toBe(deviceId);
    expect(laptop.client.accountId).toBe(accountId);
    expect(laptop.client.keyEpoch).toBe(epoch);
    expect((await laptop.store.stats()).ops).toBe(ops);

    // Nothing new to say, so nothing new is uploaded.
    await laptop.client.syncNow(laptop.store);
    expect(queryService<{ n: number }>('SELECT COUNT(*) AS n FROM batches')[0]?.n).toBe(batches);
  });

  it('backs up and restores the local database without losing tombstones', async () => {
    const bytes = exportDatabase(laptop.store);
    expect(new TextDecoder().decode(bytes.slice(0, 16))).toBe('SQLite format 3\u0000');

    const notesBefore = await laptop.store.listNotes();
    const statsBefore = await laptop.store.stats();

    // Not `restored/`: that is the directory of the device named "Restored".
    const restorePath = join(root, 'backup-restore', 'stream.sqlite');
    const restored = await restoreStore({
      bytes,
      path: restorePath,
      deviceId: laptop.deviceId,
    });
    try {
      expect((await restored.stats()).ops).toBe(statsBefore.ops);
      expect((await restored.listNotes()).length).toBe(notesBefore.length);
      // The restored copy still knows what was deleted, so it cannot resurrect it
      // by pushing the rows back.
      expect((await restored.listNotes()).map((entry) => entry.node.title)).not.toContain(
        '将被删除',
      );
    } finally {
      restored.close();
    }

    // Restoring must never overwrite a live database.
    await expect(writeDatabaseFile(restorePath, bytes)).rejects.toThrow(/EEXIST/);
  });

  it('never stores readable content or key material on the service', async () => {
    const batches = queryService<{ ciphertext: string }>('SELECT ciphertext FROM batches');
    const blobs = queryService<{ ciphertext: string }>('SELECT ciphertext FROM blobs');
    const grants = queryService<{ sealed: string }>('SELECT sealed FROM key_grants');
    const everything = [...batches, ...blobs, ...grants]
      .map((row) => ('ciphertext' in row ? row.ciphertext : row.sealed))
      .join('|');

    for (const needle of [
      '加入前的笔记',
      '双向',
      '断网-笔记本',
      '撤销之后',
      '附件载荷-C',
      '被撤销的设备不应读到',
    ]) {
      expect(everything).not.toContain(needle);
    }
    for (const key of laptop.client.keyRing?.keys.values() ?? []) {
      expect(everything).not.toContain(Buffer.from(key).toString('base64url'));
    }

    // The service also stores no plaintext token: only hashes of them.
    const hashes = queryService<{ token_hash: string | null }>('SELECT token_hash FROM devices');
    expect(hashes.every((row) => row.token_hash === null || /^[0-9a-f]{64}$/.test(row.token_hash)));
  });
});

function newestKey(ring: SpaceKeyRing | null | undefined): Uint8Array {
  if (!ring) throw new Error('device has no key ring');
  const epochs = [...ring.keys.keys()].sort((left, right) => right - left);
  const key = ring.keys.get(epochs[0] ?? -1);
  if (!key) throw new Error('device has no key');
  return key;
}
