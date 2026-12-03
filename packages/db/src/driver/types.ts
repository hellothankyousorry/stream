/**
 * The smallest database surface the rest of Stream needs.
 *
 * Four operations are enough to implement the whole storage layer, which keeps
 * the cost of supporting a second runtime (browser WASM, desktop native, tests)
 * low. Parameter binding is positional, deliberately: named parameters differ
 * between drivers.
 */

export type SqlParam = string | number | null | Uint8Array;

export interface SqlDriver {
  readonly kind: 'better-sqlite3' | 'sqljs' | 'node-sqlite';
  exec(sql: string): void;
  all<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): T[];
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): T | undefined;
  run(sql: string, params?: SqlParam[]): void;
  transaction<T>(fn: () => T): T;
  close(): void;
  /** Raw file bytes, used for backup and for persisting the WASM database. */
  export?(): Uint8Array;
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return Number(value);
  return null;
}

export function asBoolean(value: unknown): boolean {
  return value === 1 || value === true;
}
