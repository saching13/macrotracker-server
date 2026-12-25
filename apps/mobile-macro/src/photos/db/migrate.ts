import { migrateDb, type SyncDb } from '@macrotracker/mobile-core/sync';
import migrations from './migrations/migrations';

/** Brings the photos' database up to this build's schema with the bundled migrations. */
export function migratePhotosDb(db: SyncDb): Promise<void> {
  return migrateDb(db, migrations);
}
