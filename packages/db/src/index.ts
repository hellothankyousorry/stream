/**
 * Storage layer entry point.
 *
 * Drivers are exported from explicit subpaths on purpose:
 *   @stream/db/driver/better-sqlite3  -> node only
 *   @stream/db/driver/sqljs           -> browser (and node, for tests)
 *
 * Importing this module from the browser therefore never pulls a native module
 * into the bundle.
 */
export type { SqlDriver, SqlParam } from './driver/types.js';
export { asBoolean, asNumber, asString } from './driver/types.js';
export { applyOp } from './apply.js';
export { migrate, schemaVersion } from './migrate.js';
export { SqlStore, SEARCH_CAPABILITY, type SqlStoreOptions } from './store.js';
export { MIGRATIONS, TABLE_SPECS, tableSpec } from './schema.js';
