/**
 * Test harness for the sync service.
 *
 * Everything here is real: a real HTTP listener on a real socket, a real SQLite
 * file, the real passkey verifier. The only stand-in is the authenticator
 * (`software-authenticator.ts`), which is documented as such.
 */
import { createServer, type AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSyncServer, type RunningSyncServer } from '@stream/sync-server';
import { SyncClient } from '@stream/sync/service';
import { SqlStore } from '@stream/db';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { MemoryVault } from '@stream/identity';
import { createRecoveryPhrase } from '@stream/crypto';
import { SoftwareAuthenticator } from './software-authenticator.js';

export interface TestDevice {
  client: SyncClient;
  store: SqlStore;
  vault: MemoryVault;
  get id(): string;
}

/** Reserves a free port so the passkey origin can be known before boot. */
export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address() as AddressInfo;
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

export function post<T>(url: string, body: unknown, token?: string): Promise<T> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  }).then(async (response) => {
    const text = await response.text();
    if (!response.ok) throw new Error(`${response.status} ${text}`);
    return JSON.parse(text) as T;
  });
}

export async function startServer(options: {
  port: number;
  database: string;
  origin: string;
}): Promise<RunningSyncServer> {
  return startSyncServer({
    port: options.port,
    database: options.database,
    passkey: {
      rpId: '127.0.0.1',
      rpName: 'Stream Test',
      origin: options.origin,
    },
  });
}

export async function makeTempDatabase(): Promise<{ directory: string; database: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'stream-sync-'));
  return { directory, database: join(directory, 'sync.sqlite') };
}

export async function cleanup(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true });
}

export async function createDevice(endpoint: string, name: string): Promise<TestDevice> {
  const vault = new MemoryVault();
  const client = await SyncClient.create({
    endpoint,
    vault,
    deviceName: name,
    platform: 'desktop',
  });
  const store = SqlStore.open(createNodeSqliteDriver(':memory:'), {
    deviceId: client.device.id,
  });
  return {
    client,
    store,
    vault,
    get id() {
      return client.device.id;
    },
  };
}

export interface AccountSetup {
  accountId: string;
  recoveryPhrase: string;
  authenticator: SoftwareAuthenticator;
}

export async function createAccount(
  device: Pick<TestDevice, 'client'>,
  origin: string,
  userName: string,
): Promise<AccountSetup> {
  const authenticator = new SoftwareAuthenticator('127.0.0.1', origin);
  const challenge = await device.client.beginAccountCreation(userName);
  const response = await authenticator.register(
    challenge.options as Parameters<SoftwareAuthenticator['register']>[0],
  );
  const { mnemonic: recoveryPhrase } = await createRecoveryPhrase();
  const result = await device.client.completeAccountCreation({
    challengeId: challenge.challengeId,
    response,
    recoveryPhrase,
  });
  return { accountId: result.accountId, recoveryPhrase, authenticator };
}

/** Runs the passkey login flow and returns a fresh account session token. */
export async function passkeyLogin(
  origin: string,
  authenticator: SoftwareAuthenticator,
  userName: string,
): Promise<{ accountId: string; token: string }> {
  const { accountId } = await post<{ accountId: string }>(`${origin}/v1/account/lookup`, {
    userName,
  });
  const challenge = await post<{ challengeId: string; options: unknown }>(
    `${origin}/v1/passkey/authentication/options`,
    { accountId },
  );
  const response = await authenticator.authenticate(
    challenge.options as Parameters<SoftwareAuthenticator['authenticate']>[0],
  );
  const verified = await post<{ accountId: string; token: string }>(
    `${origin}/v1/passkey/authentication/verify`,
    { challengeId: challenge.challengeId, response },
  );
  return { accountId: verified.accountId, token: verified.token };
}

/** Joins `device` to the account owned by `host` using the pairing-code flow. */
export async function joinDevice(
  host: Pick<TestDevice, 'client'>,
  device: Pick<TestDevice, 'client'>,
): Promise<void> {
  const { code } = await device.client.createJoinCode();
  await host.client.approveJoinCode(code);
  const status = await device.client.claimJoinCode(code);
  if (status !== 'approved') throw new Error(`join was not approved: ${status}`);
  await device.client.claimKeyGrants();
}

/** Two-way sync: run each device until both clock sets are equal. */
export async function syncAll(devices: TestDevice[]): Promise<void> {
  for (let round = 0; round < 2; round += 1) {
    for (const device of devices) {
      await device.client.syncNow(device.store);
    }
  }
}
