import { compareHlc, decodeHlc, DELETED_FIELD, type Op } from '@stream/sync';
import type { SqlDriver } from './driver/types.js';
import { parseClocks, recordToRow, rowToRecord, upsertSql } from './mapping.js';
import type { TableSpec } from './schema.js';

/**
 * Applies one op to the materialised table.
 *
 * Returns true when the row changed. The comparison is the same rule the
 * in-memory engine uses (greatest HLC per field), which is why the two
 * implementations can be tested against the same scenarios.
 */
export function applyOp(driver: SqlDriver, spec: TableSpec, op: Op): boolean {
  const row = driver.get<Record<string, unknown>>(
    `SELECT * FROM ${spec.table} WHERE ${spec.idColumn} = ?`,
    [op.entityId],
  );

  const clocks = parseClocks(row?.clocks);
  const known = clocks[op.field];
  if (known && compareHlc(known, op.hlc) >= 0) return false;

  const knownField = op.field === DELETED_FIELD || spec.columns[op.field] !== undefined;
  if (!knownField) {
    // An op for a field this build does not know yet (newer client). Keep the
    // clock so the field is not silently overwritten later, but store nothing.
    clocks[op.field] = op.hlc;
    const record = row ? rowToRecord(spec, row) : {};
    write(driver, spec, op.entityId, record, clocks);
    return false;
  }

  const record = row ? rowToRecord(spec, row) : {};
  if (op.field === DELETED_FIELD) {
    record.deletedAt = op.value === true ? decodeHlc(op.hlc).wall : null;
  } else {
    record[op.field] = op.value;
  }
  clocks[op.field] = op.hlc;

  write(driver, spec, op.entityId, record, clocks);
  return true;
}

function write(
  driver: SqlDriver,
  spec: TableSpec,
  entityId: string,
  record: Record<string, unknown>,
  clocks: Record<string, string>,
): void {
  const { columns, params } = recordToRow(spec, entityId, record, clocks);
  driver.run(upsertSql(spec, columns), params);
}
