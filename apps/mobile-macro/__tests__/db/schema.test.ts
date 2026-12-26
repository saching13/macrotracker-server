import { randomUUID } from 'node:crypto';
import { migrateDb as migrate, SqliteStore } from '@macrotracker/mobile-core/sync';
import {
  SYNC_TABLES,
  syncKeyColumn,
  syncRowSchemas,
  type SyncRow,
  type SyncTable,
} from '@macrotracker/shared';
import { getTableColumns, type InferSelectModel } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/sql-js';
import { migrateDb } from '../../src/db/migrate';
import migrations from '../../src/db/migrations/migrations';
import * as schema from '../../src/db/schema';
import { macroDomain } from '../../src/sync/domain';
import { sqliteFile, testDb, testStore } from '../../test/db';
import { sampleRow } from '../../test/rows';

const { health_records, macroTables, prefs, reference_foods, reference_stars } = schema;

/*
 * The contract between the phone's tables and the server's rows: the same
 * columns, the same types, and a row survives SQLite unchanged.
 */

// Type level: a selected local row is the shared row type, both ways, with
// every optional column there (an older app leaves those out).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Stored<R> = { [K in keyof R]-?: Exclude<R[K], undefined> };
type Check = { [T in SyncTable]: Same<InferSelectModel<(typeof macroTables)[T]>, Stored<SyncRow<T>>> };
const sameTypes: Check = {
  user_profile: true,
  weight_entries: true,
  body_metric_entries: true,
  foods: true,
  food_servings: true,
  recipes: true,
  recipe_items: true,
  log_entries: true,
  programs: true,
  goals: true,
  targets: true,
  app_meta: true,
};

it('has a table for every synced table', () => {
  expect(Object.keys(macroTables).sort()).toEqual([...SYNC_TABLES].sort());
  expect(Object.values(sameTypes).every(Boolean)).toBe(true);
});

it.each(SYNC_TABLES)('%s mirrors the shared row schema, and the migrations create it', async (table) => {
  const wire = Object.keys(syncRowSchemas[table].shape).sort();
  const local = Object.entries(getTableColumns(macroTables[table]));
  for (const [prop, col] of local) expect(col.name).toBe(prop);
  expect(local.map(([p]) => p).sort()).toEqual(wire);
  const cols = (await testDb()).all<{ name: string }>(`select name from pragma_table_info('${table}')`);
  expect(cols.map((c) => c.name).sort()).toEqual(wire);
});

it.each(SYNC_TABLES)('a %s row round-trips through SQLite exactly', async (table) => {
  const { store } = await testStore();
  const row = sampleRow(table);
  await store.write([{ table, op: 'upsert', row }]);
  expect(await store.rows(table)).toStrictEqual([row]);
  const [pending] = await store.outbox(10);
  expect(pending).toMatchObject({ table, id: row[syncKeyColumn(table)], op: 'insert', row });
});

it.each(SYNC_TABLES)(
  'a %s row from an app without the newer columns can be edited and sent',
  async (table) => {
    const { store } = await testStore();
    const shape = syncRowSchemas[table].shape as Record<string, { isOptional(): boolean }>;
    const newer = Object.keys(shape).filter((c) => shape[c]!.isOptional());
    const row = Object.fromEntries(Object.entries(sampleRow(table)).filter(([c]) => !newer.includes(c)));
    await store.write([{ table, op: 'upsert', row }]);
    const [read] = await store.rows(table);
    for (const c of newer) expect(read![c]).toBeNull();
    // What an edit sends back: the whole row as read, nulls included.
    expect(syncRowSchemas[table].safeParse(read).error).toBeUndefined();
  },
);

it('a reset never touches the phone’s own tables', async () => {
  const { db, store } = await testStore();
  db.insert(reference_foods)
    .values({
      id: 'u1',
      name: 'Bananas, raw',
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 89,
      protein_g: 1.1,
      carb_g: 23,
      fat_g: 0.3,
      source: 'usda',
    })
    .run();
  db.insert(reference_stars).values({ food_id: 'u1' }).run();
  db.insert(prefs).values({ key: 'usda_version', value: 'v1' }).run();
  const sent = { account_id: 'a', kind: 'meal' as const, row_id: 'e1', fingerprint: 'f', at: '2026-12-20' };
  db.insert(health_records).values(sent).run();
  await store.write([{ table: 'foods', op: 'upsert', row: sampleRow('foods') }]);
  await store.reset();
  expect(db.select().from(health_records).all()).toEqual([sent]);
  expect(await store.rows('foods')).toEqual([]);
  expect(db.select().from(reference_foods).all()).toHaveLength(1);
  expect(db.select().from(reference_stars).all()).toEqual([{ food_id: 'u1' }]);
  expect(db.select().from(prefs).all()).toEqual([{ key: 'usda_version', value: 'v1' }]);
});

it('build 61 upgrades with its data, and what waits to be sent, as they were', async () => {
  const [first] = migrations.journal.entries;
  const { db: file } = await sqliteFile();
  const db = drizzle(file, { schema });
  await migrate(db, { ...migrations, journal: { ...migrations.journal, entries: [first!] } });
  expect(() => db.select().from(health_records).all()).toThrow();

  const store = new SqliteStore(db, macroDomain, { uuid: randomUUID });
  const row = sampleRow('log_entries');
  await store.write([{ table: 'log_entries', op: 'upsert', row }]);
  db.insert(prefs).values({ key: 'health_ignored_imports', value: '["w1"]' }).run();
  const tables = ['log_entries', 'prefs', 'sync_outbox', 'sync_state'];
  const all = () => tables.map((t) => file.exec(`select * from ${t}`));
  const before = all();

  await migrateDb(db);
  expect(all()).toEqual(before);
  expect(await store.rows('log_entries')).toEqual([row]);
  expect(db.select().from(health_records).all()).toEqual([]);
  await migrateDb(db); // and the next start does nothing
});
