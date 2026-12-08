/**
 * Whiteboards are their own node with a document behind them, so the storage
 * question is not "does it save" but "does the document survive a sync round
 * trip and does a no-op save stay out of the op log".
 */
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { canvasIdFor } from '@stream/core';
import { createNodeSqliteDriver } from './driver/node-sqlite.js';
import { createSqlJsDriver } from './driver/sqljs.js';
import type { SqlDriver } from './driver/types.js';
import { SqlStore } from './store.js';

const require = createRequire(import.meta.url);

const FACTORIES = [
  { name: 'node:sqlite', open: async () => createNodeSqliteDriver() },
  {
    name: 'sql.js (wasm)',
    open: () =>
      createSqlJsDriver({ locateFile: (file: string) => require.resolve(`sql.js/dist/${file}`) }),
  },
];

const DOC = {
  format: 'excalidraw',
  version: 2,
  elements: [
    { id: 'rect-1', type: 'rectangle', x: 0, y: 0, width: 120, height: 60 },
    {
      id: 'arrow-1',
      type: 'arrow',
      x: 120,
      y: 30,
      points: [
        [0, 0],
        [80, 0],
      ],
    },
  ],
  appState: { viewBackgroundColor: '#fffdfa' },
};

describe.each(FACTORIES)('canvas storage on $name', ({ open }) => {
  let driver: SqlDriver;
  let store: SqlStore;

  const setup = async (deviceId = 'device-a') => {
    driver = await open();
    store = SqlStore.open(driver, { deviceId, deviceName: 'test' });
    return store;
  };

  afterEach(() => {
    store?.close();
  });

  it('creates a canvas node and reads the document back', async () => {
    await setup();
    const created = await store.createCanvas({ document: DOC, title: '草图' });
    expect(created.node.type).toBe('canvas');
    expect(created.node.title).toBe('草图');
    expect(created.canvas.id).toBe(canvasIdFor(created.node.id));

    const loaded = await store.getCanvas(created.node.id);
    expect(loaded?.canvas.document).toEqual(DOC);
    expect(loaded?.canvas.revision).toBe(1);
  });

  it('is idempotent for the same node', async () => {
    await setup();
    const created = await store.createCanvas({ document: DOC });
    const again = await store.createCanvas({ nodeId: created.node.id, document: DOC });
    expect(again.canvas.id).toBe(created.canvas.id);
  });

  it('increments the revision on a real change', async () => {
    await setup();
    const created = await store.createCanvas({ document: DOC });
    const next = { ...DOC, elements: [] };
    await store.updateCanvas(created.node.id, next);
    const loaded = await store.getCanvas(created.node.id);
    expect(loaded?.canvas.revision).toBe(2);
    expect(loaded?.canvas.document).toEqual(next);
  });

  it('writes no op when the document did not change', async () => {
    await setup();
    const created = await store.createCanvas({ document: DOC });
    const before = store.vectorClock()['device-a'] ?? 0;
    await store.updateCanvas(created.node.id, { ...DOC });
    expect(store.vectorClock()['device-a'] ?? 0).toBe(before);
  });

  it('syncs the document to another device', async () => {
    await setup('device-a');
    const created = await store.createCanvas({ document: DOC });
    const ops = store.opsSince({});

    const otherDriver = await open();
    const other = SqlStore.open(otherDriver, { deviceId: 'device-b', deviceName: 'other' });
    other.applyRemote(ops);

    const loaded = await other.getCanvas(created.node.id);
    expect(loaded?.canvas.document).toEqual(DOC);
    expect(loaded?.node.title).toBe('白板');
    other.close();
  });

  it('survives a tombstoned canvas node without throwing', async () => {
    await setup();
    const created = await store.createCanvas({ document: DOC });
    await store.deleteNode(created.node.id);
    expect(await store.getCanvas(created.node.id)).toBeNull();
  });
});
