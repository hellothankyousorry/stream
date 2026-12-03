import type { SqlDriver } from './driver/types.js';
import { MIGRATIONS } from './schema.js';

export interface MigrationResult {
  from: number;
  to: number;
  applied: string[];
}

/** Reads `PRAGMA user_version`, which SQLite keeps in the header file. */
export function schemaVersion(driver: SqlDriver): number {
  const row = driver.get<{ user_version?: number }>('PRAGMA user_version');
  return Number(row?.user_version ?? 0);
}

/**
 * Forward-only migrations. Each migration runs inside a transaction and bumps
 * `user_version`, so an interrupted upgrade leaves the database untouched.
 */
export function migrate(driver: SqlDriver): MigrationResult {
  const from = schemaVersion(driver);
  const applied: string[] = [];

  for (const migration of MIGRATIONS) {
    if (migration.version <= from) continue;
    driver.transaction(() => {
      driver.exec(migration.sql);
      driver.exec(`PRAGMA user_version = ${migration.version}`);
    });
    applied.push(`${migration.version}_${migration.name}`);
  }

  return { from, to: schemaVersion(driver), applied };
}
