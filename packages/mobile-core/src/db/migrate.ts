import type { MigrationMeta } from 'drizzle-orm/migrator';
import type { SyncDb } from '../sync/sqlite-store';

/** What drizzle-kit writes as `migrations.js` (driver: expo). */
export interface BundledMigrations {
  journal: { entries: { idx: number; when: number; tag: string; breakpoints: boolean }[] };
  /** The SQL files, as `m0000`, `m0001`, … */
  migrations: Record<string, string>;
}

/**
 * Brings an app's local database up to its build's schema with the app's
 * bundled migrations (drizzle-kit, driver: expo). This is what
 * `drizzle-orm/expo-sqlite/migrator` does, minus its React hook (and its
 * import of React): it only needs Drizzle's synchronous SQLite dialect, so
 * Jest runs the same migrations on sql.js.
 */
export async function migrateDb(db: SyncDb, migrations: BundledMigrations): Promise<void> {
  const queries: MigrationMeta[] = migrations.journal.entries.map((entry) => {
    const sql = migrations.migrations[`m${String(entry.idx).padStart(4, '0')}`];
    if (sql === undefined) throw new Error(`Missing migration: ${entry.tag}`);
    return {
      sql: sql.split('--> statement-breakpoint'),
      bps: entry.breakpoints,
      folderMillis: entry.when,
      hash: '',
    };
  });
  const internals = db as unknown as {
    dialect: { migrate(m: MigrationMeta[], session: unknown): void };
    session: unknown;
  };
  internals.dialect.migrate(queries, internals.session);
}
