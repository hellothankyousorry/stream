import type { EntityName, VectorClock } from '@stream/core';
import { decodeHlc, HlcClock } from './hlc.js';
import { MaterializedState } from './merge.js';
import type { Op } from './ops.js';
import type { SyncStore } from './protocol.js';
import { OpFactory } from './writer.js';

/**
 * A complete "device" in memory: op log + materialised state + writer.
 * Used by the sync scenario suite and by the `npm run demo` script.
 */
export class TestDevice implements SyncStore {
  readonly state = new MaterializedState();
  readonly ops: Op[] = [];
  readonly factory: OpFactory;
  readonly clock: HlcClock;
  private wall: number;

  constructor(
    readonly deviceId: string,
    options: { now?: () => number } = {},
  ) {
    this.wall = options.now ? options.now() : Date.now();
    this.clock = new HlcClock({
      deviceId,
      now: () => (options.now ? options.now() : this.wall),
    });
    this.factory = new OpFactory({ deviceId, clock: this.clock });
  }

  /** `at` optionally pins the wall clock, so scenarios can script time. */
  write(entity: EntityName, entityId: string, fields: Record<string, unknown>, at?: number): Op[] {
    if (at !== undefined) this.wall = at;
    const ops = this.factory.create(entity, entityId, fields);
    this.ingest(ops);
    return ops;
  }

  remove(entity: EntityName, entityId: string): Op {
    const op = this.factory.delete(entity, entityId);
    this.ingest([op]);
    return op;
  }

  vectorClock(): VectorClock {
    return this.state.vectorClock;
  }

  opsSince(clocks: VectorClock): Op[] {
    return this.ops.filter((op) => op.seq > (clocks[op.deviceId] ?? 0));
  }

  applyRemote(ops: Op[]) {
    // Absorbing remote HLCs is part of the contract: a device that has seen a
    // future clock must not issue writes behind it (see ADR-0005).
    for (const op of ops) this.clock.receive(decodeHlc(op.hlc));
    return this.ingest(ops);
  }

  private ingest(ops: Op[]) {
    for (const op of ops) this.ops.push(op);
    return this.state.applyOps(ops);
  }
}
