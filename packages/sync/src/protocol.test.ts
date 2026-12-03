import { describe, expect, it } from 'vitest';
import { createHubTransport, createOfflineTransport, SyncHub } from '../src/hub.js';
import { SyncEngine } from '../src/protocol.js';
import { TestDevice } from '../src/testing.js';

const NODE_A = '01930000-0000-7000-8000-00000000000a';
const NODE_B = '01930000-0000-7000-8000-00000000000b';

function mesh(ids: string[]) {
  const hub = new SyncHub();
  const devices = new Map(
    ids.map((id) => {
      const device = new TestDevice(id);
      const engine = new SyncEngine({
        deviceId: id,
        transport: createHubTransport(hub),
        store: device,
      });
      return [id, { device, engine }] as const;
    }),
  );
  return { hub, devices };
}

function view(device: TestDevice) {
  return JSON.stringify(
    device.state.list('node').map((row) => Object.fromEntries(Object.entries(row).sort())),
  );
}

describe('sync between two devices', () => {
  it('converges after both sides sync', async () => {
    const { devices } = mesh(['laptop', 'phone']);
    const laptop = devices.get('laptop')!;
    const phone = devices.get('phone')!;

    laptop.device.write('node', NODE_A, { title: 'written offline' }, 1000);
    expect(phone.device.state.get('node', NODE_A)).toBeNull();

    await laptop.engine.sync();
    await phone.engine.sync();

    expect(phone.device.state.get('node', NODE_A)?.title).toBe('written offline');
    expect(view(phone.device)).toBe(view(laptop.device));
  });

  it('merges independent offline edits on different fields', async () => {
    const { devices } = mesh(['laptop', 'phone']);
    const laptop = devices.get('laptop')!;
    const phone = devices.get('phone')!;

    laptop.device.write('node', NODE_A, { title: 'laptop title' }, 1000);
    phone.device.write('node', NODE_A, { summary: 'phone summary' }, 1000);

    await laptop.engine.sync();
    await phone.engine.sync();
    await laptop.engine.sync();

    expect(laptop.device.state.get('node', NODE_A)).toMatchObject({
      title: 'laptop title',
      summary: 'phone summary',
    });
    expect(phone.device.state.get('node', NODE_A)).toMatchObject({
      title: 'laptop title',
      summary: 'phone summary',
    });
  });

  it('resolves a same-field conflict identically on both devices', async () => {
    const { devices } = mesh(['laptop', 'phone']);
    const laptop = devices.get('laptop')!;
    const phone = devices.get('phone')!;

    laptop.device.write('node', NODE_A, { title: 'laptop wins?' }, 1000);
    phone.device.write('node', NODE_A, { title: 'phone wins?' }, 1005);

    await laptop.engine.sync();
    await phone.engine.sync();
    await laptop.engine.sync();

    expect(laptop.device.state.get('node', NODE_A)?.title).toBe('phone wins?');
    expect(phone.device.state.get('node', NODE_A)?.title).toBe('phone wins?');
  });

  it('sends nothing on a second sync', async () => {
    const { hub, devices } = mesh(['laptop', 'phone']);
    const laptop = devices.get('laptop')!;
    const phone = devices.get('phone')!;

    laptop.device.write('node', NODE_A, { title: 'once' }, 1000);
    await laptop.engine.sync();
    await phone.engine.sync();
    const sizeAfterFirst = hub.length;

    const report = await laptop.engine.sync();
    expect(report.pushed).toBe(0);
    expect(report.applied).toBe(0);
    expect(hub.length).toBe(sizeAfterFirst);
  });
});

describe('offline behaviour', () => {
  it('keeps accepting local writes while the network is down', async () => {
    const device = new TestDevice('laptop');
    const engine = new SyncEngine({
      deviceId: 'laptop',
      transport: createOfflineTransport(),
      store: device,
    });

    device.write('node', NODE_A, { title: 'offline edit' }, 1000);
    await expect(engine.sync()).rejects.toThrow('offline');

    expect(device.state.get('node', NODE_A)?.title).toBe('offline edit');
    expect(device.ops).toHaveLength(1);
  });

  it('drains the backlog after reconnecting', async () => {
    const hub = new SyncHub();
    const laptop = new TestDevice('laptop');
    const phone = new TestDevice('phone');
    const offline = new SyncEngine({
      deviceId: 'laptop',
      transport: createOfflineTransport(),
      store: laptop,
    });

    for (let i = 0; i < 5; i += 1) {
      laptop.write('node', NODE_A, { [`field${i}`]: i }, 1000 + i);
    }
    await expect(offline.sync()).rejects.toThrow();

    const online = new SyncEngine({
      deviceId: 'laptop',
      transport: createHubTransport(hub),
      store: laptop,
    });
    const phoneEngine = new SyncEngine({
      deviceId: 'phone',
      transport: createHubTransport(hub),
      store: phone,
    });

    const report = await online.sync();
    await phoneEngine.sync();

    expect(report.pushed).toBe(5);
    expect(phone.state.get('node', NODE_A)).toMatchObject({ field0: 0, field4: 4 });
  });
});

describe('three devices', () => {
  it('converges through a shared hub', async () => {
    const { devices } = mesh(['laptop', 'phone', 'tablet']);
    const laptop = devices.get('laptop')!;
    const phone = devices.get('phone')!;
    const tablet = devices.get('tablet')!;

    laptop.device.write('node', NODE_A, { title: 'laptop' }, 1000);
    phone.device.write('node', NODE_A, { summary: 'phone' }, 1001);
    tablet.device.write('node', NODE_B, { title: 'tablet only' }, 1002);

    await laptop.engine.sync();
    await phone.engine.sync();
    await tablet.engine.sync();
    // Second round so that devices that synced before their peers existed catch up.
    await laptop.engine.sync();
    await phone.engine.sync();
    await tablet.engine.sync();

    const expected = view(laptop.device);
    expect(view(phone.device)).toBe(expected);
    expect(view(tablet.device)).toBe(expected);
    expect(tablet.device.state.get('node', NODE_A)).toMatchObject({
      title: 'laptop',
      summary: 'phone',
    });
  });

  it('propagates a deletion to every device', async () => {
    const { devices } = mesh(['laptop', 'phone', 'tablet']);
    const laptop = devices.get('laptop')!;
    const phone = devices.get('phone')!;
    const tablet = devices.get('tablet')!;

    laptop.device.write('node', NODE_A, { title: 'shared' }, 1000);
    for (const peer of [laptop, phone, tablet]) await peer.engine.sync();
    for (const peer of [laptop, phone, tablet]) await peer.engine.sync();
    expect(phone.device.state.get('node', NODE_A)).not.toBeNull();

    laptop.device.remove('node', NODE_A);
    for (const peer of [laptop, phone, tablet]) await peer.engine.sync();
    for (const peer of [laptop, phone, tablet]) await peer.engine.sync();

    expect(laptop.device.state.get('node', NODE_A)).toBeNull();
    expect(phone.device.state.get('node', NODE_A)).toBeNull();
    expect(tablet.device.state.get('node', NODE_A)).toBeNull();
    // Tombstones are retained so that a device returning from a long offline
    // period cannot resurrect the row.
    expect(phone.device.state.get('node', NODE_A, { includeDeleted: true })).not.toBeNull();
  });

  it('converges even when the hub is written in a different order', async () => {
    const first = mesh(['a', 'b', 'c']);
    const second = mesh(['a', 'b', 'c']);

    for (const group of [first, second]) {
      group.devices.get('a')!.device.write('node', NODE_A, { title: 'a' }, 1000);
      group.devices.get('b')!.device.write('node', NODE_A, { title: 'b' }, 1000);
      group.devices.get('c')!.device.write('node', NODE_A, { title: 'c' }, 1000);
    }

    // Different sync order should still land on the same winner (highest HLC).
    for (const id of ['c', 'a', 'b']) await first.devices.get(id)!.engine.sync();
    for (const id of ['a', 'b', 'c']) await second.devices.get(id)!.engine.sync();
    for (const id of ['a', 'b', 'c']) await first.devices.get(id)!.engine.sync();
    for (const id of ['a', 'b', 'c']) await second.devices.get(id)!.engine.sync();

    expect(view(first.devices.get('a')!.device)).toBe(view(second.devices.get('a')!.device));
  });
});

describe('clock skew', () => {
  it('remains deterministic when one device clock is a day ahead', async () => {
    const hub = new SyncHub();
    const normal = new TestDevice('normal');
    const skewed = new TestDevice('skewed');
    const normalEngine = new SyncEngine({
      deviceId: 'normal',
      transport: createHubTransport(hub),
      store: normal,
    });
    const skewedEngine = new SyncEngine({
      deviceId: 'skewed',
      transport: createHubTransport(hub),
      store: skewed,
    });

    normal.write('node', NODE_A, { title: 'normal write' }, 1_000_000);
    skewed.write('node', NODE_A, { title: 'skewed write' }, 1_000_000 + 86_400_000);

    await normalEngine.sync();
    await skewedEngine.sync();
    await normalEngine.sync();

    // Deterministic: both agree. Documented trade-off: the device with the fast
    // clock wins ties, which is why the transport can bound accepted clock skew.
    expect(normal.state.get('node', NODE_A)?.title).toBe('skewed write');
    expect(skewed.state.get('node', NODE_A)?.title).toBe('skewed write');

    // The normal device adopts the higher time, so its next edit wins again.
    normal.write('node', NODE_A, { title: 'later normal write' }, 1_000_000 + 86_400_001);
    await normalEngine.sync();
    await skewedEngine.sync();
    expect(skewed.state.get('node', NODE_A)?.title).toBe('later normal write');
  });
});

describe('hub idempotency', () => {
  it('stores each op once even when a client re-uploads', async () => {
    const hub = new SyncHub();
    const laptop = new TestDevice('laptop');
    const engine = new SyncEngine({
      deviceId: 'laptop',
      transport: createHubTransport(hub),
      store: laptop,
    });

    laptop.write('node', NODE_A, { title: 'x' }, 1000);
    await engine.sync();
    const size = hub.length;
    hub.receive(laptop.ops);

    expect(hub.length).toBe(size);
  });
});
