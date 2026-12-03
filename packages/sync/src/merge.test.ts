import { describe, expect, it } from 'vitest';
import { HlcClock } from '../src/hlc.js';
import { MaterializedState } from '../src/merge.js';
import { DELETED_FIELD, type Op } from '../src/ops.js';
import { OpFactory } from '../src/writer.js';

/** Deterministic pseudo-random generator so failures are reproducible. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

/** A minimal device: writes ops with an explicitly controlled wall clock. */
function device(id: string) {
  let current = 0;
  const clock = new HlcClock({ deviceId: id, now: () => current });
  const factory = new OpFactory({ deviceId: id, clock });
  return {
    write(entity: 'node', entityId: string, fields: Record<string, unknown>, at: number): Op[] {
      current = at;
      return factory.create(entity, entityId, fields);
    },
    remove(entity: 'node', entityId: string, at: number): Op {
      current = at;
      return factory.delete(entity, entityId);
    },
    restore(entity: 'node', entityId: string, at: number): Op {
      current = at;
      return factory.restore(entity, entityId);
    },
  };
}

const NODE = '01930000-0000-7000-8000-000000000001';

describe('field-level last-writer-wins', () => {
  it('keeps edits to different fields from two devices', () => {
    const a = device('a');
    const b = device('b');
    const state = new MaterializedState();
    state.applyOps([
      ...a.write('node', NODE, { title: 'from A' }, 1000),
      ...b.write('node', NODE, { summary: 'from B' }, 1002),
    ]);

    expect(state.get('node', NODE)).toMatchObject({ title: 'from A', summary: 'from B' });
  });

  it('resolves a conflicting field to the later HLC, regardless of arrival order', () => {
    const a = device('a');
    const b = device('b');
    const opsA = a.write('node', NODE, { title: 'old' }, 2000);
    const opsB = b.write('node', NODE, { title: 'new' }, 2005);

    const forward = new MaterializedState();
    forward.applyOps([...opsA, ...opsB]);

    const backward = new MaterializedState();
    backward.applyOps([...opsB, ...opsA]);

    expect(forward.get('node', NODE)?.title).toBe('new');
    expect(backward.get('node', NODE)?.title).toBe('new');
  });

  it('converges for any delivery order of the same op set', () => {
    const a = device('a');
    const b = device('b');
    const ops: Op[] = [
      ...a.write('node', NODE, { title: 'a1', summary: 'a1' }, 1000),
      ...a.write('node', NODE, { title: 'a2' }, 1010),
      ...b.write('node', NODE, { title: 'b1', color: '#fff' }, 1005),
      ...b.write('node', NODE, { summary: 'b2' }, 1015),
      ...a.write('node', NODE, { color: '#000' }, 1020),
      ...b.write('node', NODE, { color: '#abc' }, 1025),
    ];

    const random = seeded(7);
    const snapshots = new Set<string>();
    for (let round = 0; round < 25; round += 1) {
      const shuffled = [...ops].sort(() => random() - 0.5);
      const state = new MaterializedState();
      state.applyOps(shuffled);
      snapshots.add(JSON.stringify(state.get('node', NODE)));
    }

    expect(snapshots.size).toBe(1);
  });

  it('is idempotent when the same ops are replayed', () => {
    const a = device('a');
    const ops = a.write('node', NODE, { title: 'x' }, 1000);

    const state = new MaterializedState();
    const first = state.applyOps(ops);
    const second = state.applyOps(ops);

    expect(first.applied).toBe(1);
    expect(second.applied).toBe(0);
    expect(second.ignored).toBe(1);
  });

  it('keeps an older write from overwriting a newer one on a re-sync', () => {
    const a = device('a');
    const early = a.write('node', NODE, { title: 'v1' }, 3000);
    const late = a.write('node', NODE, { title: 'v2' }, 3010);

    const state = new MaterializedState();
    state.applyOps([...late, ...early]);
    expect(state.get('node', NODE)?.title).toBe('v2');
  });
});

describe('deletion', () => {
  it('hides the entity but keeps a tombstone for propagation', () => {
    const a = device('a');
    const create = a.write('node', NODE, { title: 'doomed' }, 1000);
    const remove = a.remove('node', NODE, 1001);

    const state = new MaterializedState();
    state.applyOps([...create, remove]);

    expect(state.get('node', NODE)).toBeNull();
    expect(state.get('node', NODE, { includeDeleted: true })).toMatchObject({ title: 'doomed' });
    expect(state.get('node', NODE, { includeDeleted: true })).not.toHaveProperty(DELETED_FIELD);
  });

  it('propagates a deletion to a device that still has the row', () => {
    const a = device('a');
    const create = a.write('node', NODE, { title: 'doomed' }, 1000);
    const remote = new MaterializedState();
    remote.applyOps(create);
    expect(remote.get('node', NODE)).not.toBeNull();

    remote.applyOps([a.remove('node', NODE, 1001)]);
    expect(remote.get('node', NODE)).toBeNull();
  });

  it('does not resurrect a tombstoned node when a stale edit arrives later', () => {
    const a = device('a');
    const b = device('b');
    const create = a.write('node', NODE, { title: 'v1' }, 1000);
    const remove = a.remove('node', NODE, 2000);
    // Device B edited offline at 1500, before it learned about the deletion.
    const staleEdit = b.write('node', NODE, { title: 'edited offline' }, 1500);

    const state = new MaterializedState();
    state.applyOps([...create, remove, ...staleEdit]);

    expect(state.get('node', NODE)).toBeNull();
    expect(state.get('node', NODE, { includeDeleted: true })).not.toBeNull();
  });

  it('detects a genuine concurrent delete/edit conflict instead of hiding it', () => {
    const a = device('a');
    const b = device('b');
    const create = a.write('node', NODE, { title: 'v1' }, 1000);
    // B edits after the delete with a later clock: the delete stays, and the
    // conflict is detectable because the field clock is newer than the tombstone.
    const remove = a.remove('node', NODE, 2000);
    const lateEdit = b.write('node', NODE, { title: 'late' }, 2500);

    const state = new MaterializedState();
    state.applyOps([...create, remove, ...lateEdit]);

    const record = state.getRecord('node', NODE)!;
    expect(record.isDeleted).toBe(true);
    expect(record.fields.get('title')?.value).toBe('late');
  });

  it('can be explicitly restored after deletion', () => {
    const a = device('a');
    const create = a.write('node', NODE, { title: 'v1' }, 1000);
    const remove = a.remove('node', NODE, 1001);
    const restore = a.restore('node', NODE, 1002);

    const state = new MaterializedState();
    state.applyOps([...create, remove, restore]);
    expect(state.get('node', NODE)).not.toBeNull();
  });
});

describe('snapshots & recovery', () => {
  it('reconstructs identical state from a snapshot plus later ops', () => {
    const a = device('a');
    const b = device('b');
    const early = [
      ...a.write('node', NODE, { title: 'v1' }, 1000),
      ...b.write('node', NODE, { summary: 's1' }, 1010),
    ];
    const late = [...a.write('node', NODE, { title: 'v2' }, 2000)];

    const full = new MaterializedState();
    full.applyOps([...early, ...late]);

    const afterSnapshot = new MaterializedState();
    afterSnapshot.applyOps(early);
    const snapshot = MaterializedState.fromSnapshot(afterSnapshot.toSnapshot());
    snapshot.applyOps(late);

    expect(snapshot.get('node', NODE)).toEqual(full.get('node', NODE));
    expect(snapshot.vectorClock).toEqual(full.vectorClock);
  });

  it('is JSON serialisable (recovery from disk)', () => {
    const a = device('a');
    const state = new MaterializedState();
    state.applyOps(a.write('node', NODE, { title: 'persisted' }, 1000));

    const restored = MaterializedState.fromSnapshot(
      JSON.parse(JSON.stringify(state.toSnapshot())) as ReturnType<MaterializedState['toSnapshot']>,
    );
    expect(restored.get('node', NODE)?.title).toBe('persisted');
  });

  it('rejects unknown snapshot versions', () => {
    expect(() =>
      MaterializedState.fromSnapshot({ version: 2, clocks: {}, entities: [] } as never),
    ).toThrow(/unsupported snapshot version/);
  });
});
