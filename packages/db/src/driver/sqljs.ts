import initSqlJs, { type Database } from 'sql.js';
import type { SqlDriver, SqlParam } from './types.js';

export interface SqlJsDriverOptions {
  /** Existing database bytes (e.g. restored from IndexedDB). */
  data?: Uint8Array;
  /** Overrides WASM location; the browser bundle passes a `?url` import here. */
  locateFile?: (file: string) => string;
}

/**
 * Runs the same schema in the browser. SQLite compiled to WebAssembly, held in
 * memory and persisted by the host (IndexedDB snapshot, or OPFS later).
 *
 * This is the driver that makes "the web app has no server" true rather than
 * aspirational: no network call is needed to read or write user data.
 */
export async function createSqlJsDriver(options: SqlJsDriverOptions = {}): Promise<SqlDriver> {
  const SQL = await initSqlJs(options.locateFile ? { locateFile: options.locateFile } : undefined);
  const db: Database = options.data ? new SQL.Database(options.data) : new SQL.Database();
  let depth = 0;

  const bind = (sql: string, params: SqlParam[]) => {
    const statement = db.prepare(sql);
    if (params.length > 0) statement.bind(params);
    return statement;
  };

  const driver: SqlDriver = {
    kind: 'sqljs',
    exec(sql) {
      db.exec(sql);
    },
    all<T>(sql: string, params: SqlParam[] = []) {
      const statement = bind(sql, params);
      const rows: T[] = [];
      try {
        while (statement.step()) rows.push(statement.getAsObject() as T);
      } finally {
        statement.free();
      }
      return rows;
    },
    get<T>(sql: string, params: SqlParam[] = []) {
      const rows = driver.all<T>(sql, params);
      return rows[0];
    },
    run(sql, params = []) {
      const statement = bind(sql, params);
      try {
        statement.step();
      } finally {
        statement.free();
      }
    },
    transaction<T>(fn: () => T): T {
      const savepoint = `sp_${depth}`;
      depth += 1;
      if (depth === 1) db.run('BEGIN');
      else db.run(`SAVEPOINT ${savepoint}`);
      try {
        const result = fn();
        if (depth === 1) db.run('COMMIT');
        else db.run(`RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        if (depth === 1) db.run('ROLLBACK');
        else db.run(`ROLLBACK TO ${savepoint}`);
        throw error;
      } finally {
        depth -= 1;
      }
    },
    close() {
      db.close();
    },
    export() {
      return db.export();
    },
  };

  return driver;
}
