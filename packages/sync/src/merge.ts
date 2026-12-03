import type { EntityName } from '@stream/core';
import { compareHlc } from './hlc.js';
import {
  advanceClock,
  DELETED_FIELD,
  entityKey,
  type Op,
  type VectorClock,
  validateOp,
} from './ops.js';

export interface FieldState {
  hlc: string;
  value: unknown;
}

/**
 * A single entity as a bag of per-field registers.
 *
 * This is the merge semantics in one sentence: for every (entity, id, field)
 * keep the value with the greatest HLC. Because the comparison is a total order,
 * applying the same ops in any order on any device produces the same result.
 */
export class EntityRecord {
  readonly fields = new Map<string, FieldState>();

  constructor(
    readonly entity: EntityName,
    readonly id: string,
  ) {}

  /** Returns true when the op changed the state. */
  apply(op: Op): boolean {
    const current = this.fields.get(op.field);
    if (current && compareHlc(current.hlc, op.hlc) >= 0) return false;
    this.fields.set(op.field, { hlc: op.hlc, value: op.value });
    return true;
  }

  get isDeleted(): boolean {
    return this.fields.get(DELETED_FIELD)?.value === true;
  }

  get updatedHlc(): string | null {
    let max: string | null = null;
    for (const state of this.fields.values()) {
      if (max === null || compareHlc(state.hlc, max) > 0) max = state.hlc;
    }
    return max;
  }

  /** Fields are emitted in sorted order so that serialised state is comparable. */
  toObject(): Record<string, unknown> {
    const out: Record<string, unknown> = { id: this.id };
    for (const field of [...this.fields.keys()].sort()) {
      if (field === DELETED_FIELD) continue;
      out[field] = this.fields.get(field)?.value;
    }
    return out;
  }
}

export interface ApplySummary {
  applied: number;
  ignored: number;
  entities: number;
}

export interface Snapshot {
  version: 1;
  clocks: VectorClock;
  entities: Array<{
    entity: EntityName;
    id: string;
    fields: Record<string, FieldState>;
  }>;
}

/**
 * In-memory materialisation used by the sync tests, the sync CLI and any host
 * that does not need SQL. The SQL layer implements the same semantics column by
 * column; both are exercised against the same scenario suite.
 */
export class MaterializedState {
  private readonly entities = new Map<string, EntityRecord>();
  private clocks: VectorClock = {};

  get vectorClock(): VectorClock {
    return this.clocks;
  }

  applyOp(op: Op): boolean {
    validateOp(op);
    const key = entityKey(op.entity, op.entityId);
    let record = this.entities.get(key);
    if (!record) {
      record = new EntityRecord(op.entity, op.entityId);
      this.entities.set(key, record);
    }
    const changed = record.apply(op);
    this.clocks = advanceClock(this.clocks, op);
    return changed;
  }

  applyOps(ops: Iterable<Op>): ApplySummary {
    let applied = 0;
    let ignored = 0;
    const touched = new Set<string>();
    for (const op of ops) {
      if (this.applyOp(op)) {
        applied += 1;
        touched.add(entityKey(op.entity, op.entityId));
      } else {
        ignored += 1;
      }
    }
    return { applied, ignored, entities: touched.size };
  }

  get(entity: EntityName, id: string, options: { includeDeleted?: boolean } = {}) {
    const record = this.entities.get(entityKey(entity, id));
    if (!record) return null;
    if (record.isDeleted && !options.includeDeleted) return null;
    return record.toObject();
  }

  getRecord(entity: EntityName, id: string): EntityRecord | null {
    return this.entities.get(entityKey(entity, id)) ?? null;
  }

  list(entity: EntityName, options: { includeDeleted?: boolean } = {}): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const record of this.entities.values()) {
      if (record.entity !== entity) continue;
      if (record.isDeleted && !options.includeDeleted) continue;
      out.push(record.toObject());
    }
    return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }

  get size(): number {
    return this.entities.size;
  }

  /** Compacted representation: state without the op history. */
  toSnapshot(): Snapshot {
    const entities: Snapshot['entities'] = [];
    for (const record of this.entities.values()) {
      const fields: Record<string, FieldState> = {};
      for (const [field, state] of record.fields) fields[field] = { ...state };
      entities.push({ entity: record.entity, id: record.id, fields });
    }
    return { version: 1, clocks: { ...this.clocks }, entities };
  }

  static fromSnapshot(snapshot: Snapshot): MaterializedState {
    if (snapshot.version !== 1) throw new Error(`unsupported snapshot version ${snapshot.version}`);
    const state = new MaterializedState();
    state.clocks = { ...snapshot.clocks };
    for (const entry of snapshot.entities) {
      const record = new EntityRecord(entry.entity, entry.id);
      for (const [field, value] of Object.entries(entry.fields)) record.fields.set(field, value);
      state.entities.set(entityKey(entry.entity, entry.id), record);
    }
    return state;
  }
}
