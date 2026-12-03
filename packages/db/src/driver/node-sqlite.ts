import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SqlDriver, SqlParam } from './types.js';

interface NodeSqliteStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): unknown;
}

interface NodeSqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

/**
 * Node driver built on the SQLite bindings that ship with Node 22.
 *
 * Chosen over better-sqlite3 so that installing Stream never triggers a native
 * compilation step (no Visual Studio build tools, no prebuild download). The
 * API is marked experimental by Node, so it is isolated here and covered by the
 * same test suite as the browser driver; swapping it out means editing one file
 * (ADR-0002).
 */
export function createNodeSqliteDriver(filename = ':memory:'): SqlDriver {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
    DatabaseSync: new (path: string) => NodeSqliteDatabase;
  };
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode = WAL');

  const cache = new Map<string, NodeSqliteStatement>();
  const statement = (sql: string) => {
    let prepared = cache.get(sql);
    if (!prepared) {
      prepared = db.prepare(sql);
      cache.set(sql, prepared);
    }
    return prepared;
  };

  let depth = 0;

  return {
    kind: 'node-sqlite',
    exec(sql) {
      db.exec(sql);
    },
    all<T>(sql: string, params: SqlParam[] = []) {
      return statement(sql).all(...params) as T[];
    },
    get<T>(sql: string, params: SqlParam[] = []) {
      return statement(sql).get(...params) as T | undefined;
    },
    run(sql, params = []) {
      statement(sql).run(...params);
    },
    transaction<T>(fn: () => T): T {
      const savepoint = `sp_${depth}`;
      depth += 1;
      if (depth === 1) db.exec('BEGIN');
      else db.exec(`SAVEPOINT ${savepoint}`);
      try {
        const result = fn();
        if (depth === 1) db.exec('COMMIT');
        else db.exec(`RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        if (depth === 1) db.exec('ROLLBACK');
        else db.exec(`ROLLBACK TO ${savepoint}`);
        throw error;
      } finally {
        depth -= 1;
      }
    },
    /**
     * A consistent snapshot as file bytes, same contract as the WASM driver.
     *
     * `VACUUM INTO` writes a checkpointed copy in one statement, so the result is
     * a complete database file rather than a torn WAL. It cannot run inside a
     * transaction, which is fine: backups are taken between writes, and calling
     * this mid-transaction throws instead of producing a subtly broken copy.
     */
    export() {
      const directory = mkdtempSync(join(tmpdir(), 'stream-export-'));
      const target = join(directory, 'snapshot.sqlite');
      try {
        db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
        return new Uint8Array(readFileSync(target));
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    close() {
      cache.clear();
      db.close();
    },
  };
}
