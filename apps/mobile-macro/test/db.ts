import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SqliteStore, type LocalWrite } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { drizzle } from 'drizzle-orm/sql-js';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import manifest from '../assets/usda_foods.json';
import { MacroData } from '../src/data/macro-data';
import { migrateDb } from '../src/db/migrate';
import type { ReferenceFile } from '../src/db/reference-foods';
import * as schema from '../src/db/schema';
import { macroDomain } from '../src/sync/domain';

let SQL: Promise<SqlJsStatic> | null = null;
const sqlJs = () => (SQL ??= initSqlJs());

/** A fresh in-memory SQLite (sql.js, WebAssembly) with the app's bundled migrations applied. */
export async function testDb() {
  const db = drizzle(new (await sqlJs()).Database(), { schema });
  await migrateDb(db);
  return db;
}
export type TestDb = Awaited<ReturnType<typeof testDb>>;

export async function testStore(now?: () => number) {
  const db = await testDb();
  return { db, store: new SqliteStore(db, macroDomain, { uuid: randomUUID, ...(now ? { now } : {}) }) };
}

/** The data layer on a fresh database, writing as the app does. */
export async function testData(now: () => Date = () => new Date()) {
  const { db, store } = await testStore(() => now().getTime());
  const writes: LocalWrite<SyncTable>[][] = [];
  const data = new MacroData({
    db,
    store,
    uuid: randomUUID,
    now,
    write: (w, also) => {
      writes.push(w);
      return store.write(w, { also });
    },
  });
  return { db, store, data, writes };
}

/** sql.js keeps its databases as files in one virtual file system, where one can attach another. */
const open: Database[] = [];
export async function sqliteFile(bytes?: Uint8Array): Promise<{ db: Database; path: string }> {
  const db = new (await sqlJs()).Database(bytes);
  open.push(db);
  return { db, path: (db as unknown as { filename: string }).filename };
}

/** The USDA file the app ships. */
export async function usdaFile(): Promise<ReferenceFile> {
  const bytes = readFileSync(join(__dirname, '../assets/usda_foods.sqlite'));
  return { path: (await sqliteFile(bytes)).path, version: manifest.sha256, rows: manifest.rows };
}
