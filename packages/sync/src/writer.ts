import { newId } from '@stream/core';
import type { EntityName } from '@stream/core';
import { encodeHlc, type HlcClock } from './hlc.js';
import { DELETED_FIELD, type Op } from './ops.js';

export interface OpFactoryOptions {
  deviceId: string;
  clock: HlcClock;
  /** Continue the per-device sequence after a restart. */
  seqStart?: number;
  newOpId?: () => string;
}

/**
 * Turns an intent ("set these fields on this entity") into ops.
 *
 * Every write in Stream goes through here, which is what guarantees that the
 * local database and the operation log can never disagree: one code path,
 * one transaction (see `@stream/db` `commitOp`).
 */
export class OpFactory {
  private seq: number;

  constructor(private readonly options: OpFactoryOptions) {
    this.seq = options.seqStart ?? 0;
  }

  get deviceId(): string {
    return this.options.deviceId;
  }

  get lastSeq(): number {
    return this.seq;
  }

  create(entity: EntityName, entityId: string, fields: Record<string, unknown>): Op[] {
    const ops: Op[] = [];
    for (const [field, value] of Object.entries(fields)) {
      ops.push(this.op(entity, entityId, field, value));
    }
    return ops;
  }

  delete(entity: EntityName, entityId: string): Op {
    return this.op(entity, entityId, DELETED_FIELD, true);
  }

  restore(entity: EntityName, entityId: string): Op {
    return this.op(entity, entityId, DELETED_FIELD, false);
  }

  private op(entity: EntityName, entityId: string, field: string, value: unknown): Op {
    this.seq += 1;
    const hlc = this.options.clock.issue();
    return {
      id: this.options.newOpId ? this.options.newOpId() : newId(hlc.wall),
      deviceId: this.options.deviceId,
      seq: this.seq,
      hlc: encodeHlc(hlc),
      entity,
      entityId,
      field,
      value,
    };
  }
}
