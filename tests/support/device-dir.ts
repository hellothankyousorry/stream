/**
 * A device that lives on disk: its own data directory, its own SQLite file, its
 * own secret vault directory, its own device identity.
 *
 * The in-memory harness (`test-server.ts`) is faster but proves less: it cannot
 * show that identity survives a restart, that the key ring is actually persisted
 * outside the database, or that two clients do not share a cache. This one can,
 * which is why the lifecycle suite uses it.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { SqlStore } from '@stream/db';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import { FileVault } from '@stream/identity/node';
import { SyncClient } from '@stream/sync/service';
import type { ServiceProcess } from './service-process.js';

export interface DiskDevice {
  name: string;
  /** Everything this device owns on disk. Deleting it deletes the device. */
  directory: string;
  databasePath: string;
  vaultDirectory: string;
  vault: FileVault;
  client: SyncClient;
  store: SqlStore;
  readonly deviceId: string;
}

export async function createDiskDevice(options: {
  root: string;
  name: string;
  endpoint: string;
  /** Injected to simulate a network that fails mid-flight. */
  fetch?: typeof fetch;
}): Promise<DiskDevice> {
  const directory = join(options.root, slug(options.name));
  const vaultDirectory = join(directory, 'secrets');
  await mkdir(vaultDirectory, { recursive: true });

  const vault = new FileVault(vaultDirectory);
  const client = await SyncClient.create({
    endpoint: options.endpoint,
    vault,
    deviceName: options.name,
    platform: 'desktop',
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  const databasePath = join(directory, 'stream.sqlite');
  const store = openStore(databasePath, client.device.id);

  return {
    name: options.name,
    directory,
    databasePath,
    vaultDirectory,
    vault,
    client,
    store,
    get deviceId() {
      return client.device.id;
    },
  };
}

/**
 * Closes the store and rebuilds client + store from the same directory.
 *
 * This is what a process restart looks like to the sync layer: nothing in memory
 * survives, only what was written to the vault and the database.
 */
export async function reopenDiskDevice(
  device: DiskDevice,
  endpoint: string,
  fetchImpl?: typeof fetch,
): Promise<DiskDevice> {
  closeDiskDevice(device);
  const vault = new FileVault(device.vaultDirectory);
  const client = await SyncClient.create({
    endpoint,
    vault,
    deviceName: device.name,
    platform: 'desktop',
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  const store = openStore(device.databasePath, client.device.id);

  return {
    name: device.name,
    directory: device.directory,
    databasePath: device.databasePath,
    vaultDirectory: device.vaultDirectory,
    vault,
    client,
    store,
    get deviceId() {
      return client.device.id;
    },
  };
}

function openStore(path: string, deviceId: string): SqlStore {
  const driver = createNodeSqliteDriver(path);
  try {
    return SqlStore.open(driver, { deviceId });
  } catch (error) {
    try {
      driver.close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], String(error), { cause: error });
    }
    throw error;
  }
}

const closedDevices = new WeakSet<DiskDevice>();

export function closeDiskDevice(device: DiskDevice | undefined): void {
  if (!device || closedDevices.has(device)) return;
  device.store.close();
  closedDevices.add(device);
}

/** Attempt every cleanup step even when setup only acquired some resources. */
export async function cleanupDiskSuite(
  root: string | undefined,
  service: ServiceProcess | undefined,
  ...devices: Array<DiskDevice | undefined>
): Promise<void> {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => service?.stop()),
    ...devices.map(async (device) => closeDiskDevice(device)),
  ]);
  const errors = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : [],
  );
  try {
    if (root) await rm(root, { recursive: true, force: true });
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, 'disk synchronization suite cleanup failed');
}

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
