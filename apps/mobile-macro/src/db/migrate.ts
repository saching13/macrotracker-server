import { migrateDb as migrate, type SyncDb } from '@macrotracker/mobile-core/sync';
import migrations from './migrations/migrations';

/** Brings the local database up to this build's schema with the bundled migrations. */
export function migrateDb(db: SyncDb): Promise<void> {
  return migrate(db, migrations);
}
