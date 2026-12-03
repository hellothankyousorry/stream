import type { ColumnSpec, TableSpec } from './schema.js';

/** Field name -> column value, in the shape the driver expects. */
export function encodeColumn(spec: ColumnSpec, value: unknown): string | number | null {
  if (value === undefined || value === null) return null;
  switch (spec.type) {
    case 'json':
      return JSON.stringify(value);
    case 'bool':
      return value ? 1 : 0;
    case 'int':
    case 'real':
      return typeof value === 'number' ? value : Number(value);
    case 'text':
      // Only strings reach a text column; anything else is a data defect.
      return typeof value === 'string' ? value : '';
  }
}

/** Column value -> field value, restoring JSON and booleans. */
export function decodeColumn(spec: ColumnSpec, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (spec.type) {
    case 'json':
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return null;
      }
    case 'bool':
      return value === 1 || value === true;
    case 'int':
    case 'real':
      return typeof value === 'number' ? value : Number(value);
    case 'text':
      // Only strings reach a text column; anything else is a data defect.
      return typeof value === 'string' ? value : '';
  }
}

export function rowToRecord(
  spec: TableSpec,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const record: Record<string, unknown> = { [spec.idField]: row[spec.idColumn] ?? null };
  for (const [field, column] of Object.entries(spec.columns)) {
    record[field] = decodeColumn(column, row[column.column]);
  }
  return record;
}

export function recordToRow(
  spec: TableSpec,
  entityId: string,
  record: Record<string, unknown>,
  clocks: Record<string, string>,
): { columns: string[]; params: (string | number | null)[] } {
  const columns: string[] = [spec.idColumn];
  const params: (string | number | null)[] = [entityId];
  for (const [field, column] of Object.entries(spec.columns)) {
    columns.push(column.column);
    params.push(encodeColumn(column, record[field]));
  }
  columns.push('clocks');
  params.push(JSON.stringify(clocks));
  return { columns, params };
}

export function upsertSql(spec: TableSpec, columns: string[]): string {
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter((column) => column !== spec.idColumn)
    .map((column) => `${column} = excluded.${column}`)
    .join(', ');
  return `INSERT INTO ${spec.table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${spec.idColumn}) DO UPDATE SET ${updates}`;
}

export function parseClocks(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || raw.length === 0) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}
