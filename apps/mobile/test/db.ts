import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/sql-js';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { migrateDb } from '../src/db/migrate';
import * as schema from '../src/db/schema';
import { SqliteStore } from '../src/sync/sqlite-store';

let SQL: Promise<SqlJsStatic> | null = null;

/** A fresh in-memory SQLite (sql.js, WebAssembly) with the app's bundled migrations applied. */
export async function testDb() {
  SQL ??= initSqlJs();
  const db = drizzle(new (await SQL).Database(), { schema });
  await migrateDb(db);
  return db;
}

/** A LocalStore on a fresh database. */
export async function testStore(now?: () => number) {
  const db = await testDb();
  return { db, store: new SqliteStore(db, { uuid: randomUUID, ...(now ? { now } : {}) }) };
}
