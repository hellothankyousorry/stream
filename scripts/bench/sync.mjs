// Run with node --import tsx scripts/bench/sync.mjs.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { createNodeSqliteDriver } from '@stream/db/driver/node-sqlite';
import {
  createAccount,
  freePort,
  joinDevice,
  startServer,
  cleanup,
} from '../../tests/support/test-server.ts';
import { createDiskDevice, closeDiskDevice } from '../../tests/support/device-dir.ts';
import { NotificationStream } from '../../packages/sync/src/stream.ts';
import { fixture, report, summarize } from './common.mjs';

const { result, save } = await report('sync');
const temporary = await mkdtemp(join(tmpdir(), 'stream-bench-'));
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const boot = () => startServer({ port, origin, database: join(temporary, 'service.sqlite') });
let server;
let sender;
let receiver;
let stream;
const obs = result.observations;

async function waitUntil(predicate) {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error('notification timed out');
    await delay(10);
  }
}

try {
  server = await boot();
  sender = await createDiskDevice({ root: temporary, name: 'Benchmark sender', endpoint: origin });
  receiver = await createDiskDevice({
    root: temporary,
    name: 'Benchmark receiver',
    endpoint: origin,
  });
  await createAccount(sender, origin, 'benchmark');
  await joinDevice(sender, receiver);
  await sender.client.syncNow(sender.store);
  await receiver.client.syncNow(receiver.store);
  let notifyAt = 0;
  stream = new NotificationStream({
    ...receiver.client.notificationTarget(),
    onNotify: () => {
      notifyAt = performance.now();
    },
  });
  stream.start();
  await waitUntil(() => stream.state === 'open');
  await waitUntil(() => server.notifications.size === 1);
  const note = await sender.store.createNote(fixture(0));
  await sender.client.syncNow(sender.store);
  await receiver.client.syncNow(receiver.store);
  const notifications = [];
  const visible = [];
  for (let i = -3; i < 20; i++) {
    const start = performance.now();
    const title = `在线改名 ${i}`;
    notifyAt = 0;
    await sender.store.updateNote(note.node.id, { title });
    await sender.client.syncNow(sender.store);
    await waitUntil(() => notifyAt !== 0);
    await receiver.client.syncNow(receiver.store);
    assert.equal(
      (await receiver.store.listNotes()).find((entry) => entry.node.id === note.node.id)?.node
        .title,
      title,
    );
    if (i >= 0) {
      notifications.push(notifyAt - start);
      visible.push(performance.now() - start);
    }
  }
  obs.onlineRename = {
    warmup: 3,
    notification: summarize(notifications),
    receiverStore: summarize(visible),
  };
  obs.streamLifecycle = [];
  for (let i = 0; i < 20; i++) {
    stream.stop();
    await waitUntil(() => server.notifications.size === 0);
    stream.start();
    await waitUntil(() => server.notifications.size === 1);
    obs.streamLifecycle.push({ cycle: i + 1, subscribersOpen: server.notifications.size });
  }
  stream.stop();
  await waitUntil(() => server.notifications.size === 0);
  obs.subscribersAfterStop = server.notifications.size;
  await save();

  obs.offlineBatches = [];
  let index = 1;
  for (const count of [10, 100, 1000]) {
    stream.stop();
    await server.close();
    server = undefined;
    const before = (await sender.store.vectorClock())[sender.deviceId] ?? 0;
    const writeStart = performance.now();
    let last;
    for (let i = 0; i < count; i++) last = await sender.store.createNote(fixture(index++));
    const writeMs = performance.now() - writeStart;
    const after = (await sender.store.vectorClock())[sender.deviceId] ?? 0;
    await assert.rejects(() => sender.client.syncNow(sender.store));
    const restart = performance.now();
    server = await boot();
    const bootMs = performance.now() - restart;
    const start = performance.now();
    await sender.client.syncNow(sender.store);
    const pushMs = performance.now() - start;
    await receiver.client.syncNow(receiver.store);
    const db = createNodeSqliteDriver(receiver.databasePath);
    let received;
    try {
      received = db.get('SELECT count(*) AS count FROM notes WHERE deleted_at IS NULL').count;
    } finally {
      db.close();
    }
    assert.equal(received, index);
    assert.ok(
      (await receiver.store.searchNotes(last.node.title)).some(
        (hit) => hit.nodeId === last.node.id,
      ),
    );
    obs.offlineBatches.push({
      count,
      operations: after - before,
      writeMs,
      bootMs,
      pushMs,
      receiverStoreMs: performance.now() - start,
      received,
    });
    await save();
  }
} finally {
  stream?.stop();
  if (sender) closeDiskDevice(sender);
  if (receiver) closeDiskDevice(receiver);
  await server?.close();
  await cleanup(temporary);
}
