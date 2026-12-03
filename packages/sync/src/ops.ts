import type { EntityName, VectorClock } from '@stream/core';
import { decodeHlc } from './hlc.js';

/**
 * The unit of replication.
 *
 * Every local write is expressed as a set of field-level operations. Field level
 * (rather than entity level) is what makes concurrent edits mergeable: two
 * devices editing different fields of the same node produce two independent
 * ops that both survive. See ADR-0005.
 */
export interface Op {
  /** Stable op id (uuid). Makes replay idempotent. */
  id: string;
  deviceId: string;
  /** Per-device monotonically increasing sequence number. */
  seq: number;
  /** Encoded HLC, used for per-field last-writer-wins resolution. */
  hlc: string;
  entity: EntityName;
  entityId: string;
  field: string;
  value: unknown;
}

/** Sentinel field used to express deletion as an ordinary LWW write. */
export const DELETED_FIELD = '__deleted';

export type { VectorClock };

export interface OpBatch {
  deviceId: string;
  ops: Op[];
}

export class OpValidationError extends Error {
  constructor(
    message: string,
    readonly op: Partial<Op>,
  ) {
    super(message);
    this.name = 'OpValidationError';
  }
}

export function validateOp(op: Op): void {
  if (!op.id) throw new OpValidationError('op.id is required', op);
  if (!op.deviceId) throw new OpValidationError('op.deviceId is required', op);
  if (!Number.isInteger(op.seq) || op.seq < 1) {
    throw new OpValidationError('op.seq must be a positive integer', op);
  }
  if (!op.entity) throw new OpValidationError('op.entity is required', op);
  if (!op.entityId) throw new OpValidationError('op.entityId is required', op);
  if (!op.field) throw new OpValidationError('op.field is required', op);
  let decoded;
  try {
    decoded = decodeHlc(op.hlc);
  } catch {
    throw new OpValidationError(`op.hlc is malformed: ${op.hlc}`, op);
  }
  if (decoded.deviceId !== op.deviceId) {
    throw new OpValidationError('op.hlc deviceId must match op.deviceId', op);
  }
}

export function advanceClock(clock: VectorClock, op: Op): VectorClock {
  const current = clock[op.deviceId] ?? 0;
  return op.seq > current ? { ...clock, [op.deviceId]: op.seq } : clock;
}

export function mergeClocks(a: VectorClock, b: VectorClock): VectorClock {
  const out: VectorClock = { ...a };
  for (const [device, seq] of Object.entries(b)) {
    out[device] = Math.max(out[device] ?? 0, seq);
  }
  return out;
}

/** True when `clock` already contains every op in `other`. */
export function dominates(clock: VectorClock, other: VectorClock): boolean {
  return Object.entries(other).every(([device, seq]) => (clock[device] ?? 0) >= seq);
}

export function entityKey(entity: EntityName, entityId: string): string {
  return `${entity}:${entityId}`;
}
