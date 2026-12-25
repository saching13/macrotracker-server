import { drizzle } from 'drizzle-orm/expo-sqlite/driver';
import { openDatabaseSync } from 'expo-sqlite';
import { migratePhotosDb } from './migrate';
import * as schema from './schema';

/** The photos' database, migrated to this build's schema. */
export async function openPhotosDb() {
  const db = drizzle(openDatabaseSync('photos.db'), { schema });
  await migratePhotosDb(db);
  return db;
}
