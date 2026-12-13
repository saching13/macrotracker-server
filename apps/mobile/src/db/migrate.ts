import type { MigrationMeta } from 'drizzle-orm/migrator';
import type { SyncDb } from '../sync/sqlite-store';
import migrations from './migrations/migrations';

/**
 * Brings the local database up to this build's schema with the bundled
 * migrations (drizzle-kit, driver: expo). This is what
 * `drizzle-orm/expo-sqlite/migrator` does, minus its React hook (and its
 * import of React): it only needs Drizzle's synchronous SQLite dialect, so
 * Jest runs the same migrations on sql.js.
 */
export async function migrateDb(db: SyncDb): Promise<void> {
  const queries: MigrationMeta[] = migrations.journal.entries.map((entry) => {
    const sql = (migrations.migrations as Record<string, string>)[`m${String(entry.idx).padStart(4, '0')}`];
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
