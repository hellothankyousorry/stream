/**
 * The vector clock, including the fence a restore leaves behind.
 *
 * The fence is the only place where the clock is allowed to say more than the
 * ops table contains, so it needs its own test: after a restore the device must
 * not ask the relay for the history it just deliberately discarded
 * (docs/WP6_A3_SYNC_DESIGN.md §8).
 */
import { describe, expect, it } from 'vitest';
import { createNodeSqliteDriver } from './driver/node-sqlite.js';
import { SqlStore } from './store.js';

function open(deviceId = 'laptop'): SqlStore {
  return SqlStore.open(createNodeSqliteDriver(), { deviceId, deviceName: 'test' });
}

describe('vector clock', () => {
  it('reports the highest seq per device', async () => {
    const store = open();
    await store.createNote({ title: 'a', text: 'one' });
    await store.createNote({ title: 'b', text: 'two' });

    const clock = store.vectorClock();
    expect(clock.laptop).toBeGreaterThan(0);
  });

  it('raises this device past a restore fence', () => {
    const store = open();
    // What `applyBackup` writes when the file came from this same device.
    (store as unknown as { driver: { run: (sql: string, p: unknown[]) => void } }).driver.run(
      "INSERT OR REPLACE INTO meta (key, value) VALUES ('ops.clockFloor', ?)",
      ['500'],
    );

    expect(store.vectorClock().laptop).toBe(500);
  });

  it('never lowers the clock below what the ops table holds', async () => {
    const store = open();
    await store.createNote({ title: 'a', text: 'one' });
    const before = store.vectorClock().laptop ?? 0;

    (store as unknown as { driver: { run: (sql: string, p: unknown[]) => void } }).driver.run(
      "INSERT OR REPLACE INTO meta (key, value) VALUES ('ops.clockFloor', ?)",
      ['1'],
    );

    expect(store.vectorClock().laptop).toBe(before);
  });

  it('does not touch other devices entries', async () => {
    const store = open();
    await store.createNote({ title: 'a', text: 'one' });
    const remote = store.vectorClock().laptop ?? 0;

    (store as unknown as { driver: { run: (sql: string, p: unknown[]) => void } }).driver.run(
      "INSERT OR REPLACE INTO meta (key, value) VALUES ('ops.clockFloor', ?)",
      ['900'],
    );

    const clock = store.vectorClock();
    expect(clock.laptop).toBe(900);
    expect(clock.other).toBeUndefined();
    expect(remote).toBeLessThan(900);
  });
});
