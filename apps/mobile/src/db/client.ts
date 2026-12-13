// The driver module only: `drizzle-orm/expo-sqlite` itself also loads its
// live-query hook (React and expo-sqlite's change listener), which we don't use.
import { drizzle } from 'drizzle-orm/expo-sqlite/driver';
import { openDatabaseSync } from 'expo-sqlite';
import { migrateDb } from './migrate';
import * as schema from './schema';

/** The local fitness database, migrated to this build's schema. */
export async function openFitnessDb() {
  const db = drizzle(openDatabaseSync('fitness.db'), { schema });
  await migrateDb(db);
  return db;
}
