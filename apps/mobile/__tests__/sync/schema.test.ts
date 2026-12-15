import { FITNESS_TABLES, fitnessRowSchemas, type FitnessRow, type FitnessTable } from '@macrotracker/shared';
import { getTableColumns, type InferSelectModel } from 'drizzle-orm';
import { fitTables } from '../../src/db/schema';
import { testDb, testStore } from '../../test/db';
import { sampleRow } from '../../test/rows';

/*
 * The contract between the phone's tables and the server's rows: the same
 * columns, the same types, and a row survives SQLite unchanged.
 */

// Type level: a selected local row is exactly the shared row type, both ways.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// Columns added later are optional on the wire (an older app leaves them out); stored, they're always there.
type Stored<R> = { [K in keyof R]-?: R[K] };
type Check = { [T in FitnessTable]: Same<InferSelectModel<(typeof fitTables)[T]>, Stored<FitnessRow<T>>> };
const sameTypes: Check = {
  fit_exercises: true,
  fit_routine_folders: true,
  fit_routines: true,
  fit_routine_exercises: true,
  fit_routine_sets: true,
  fit_workouts: true,
  fit_workout_exercises: true,
  fit_workout_sets: true,
  fit_body_measurements: true,
  fit_progress_photos: true,
  fit_schedule: true,
  fit_schedule_moves: true,
  fit_settings: true,
  fit_gyms: true,
};

describe('local schema', () => {
  it('has a table for every synced table', () => {
    expect(Object.keys(fitTables).sort()).toEqual([...FITNESS_TABLES].sort());
    expect(Object.values(sameTypes).every(Boolean)).toBe(true);
  });

  it.each(FITNESS_TABLES)('%s mirrors the shared row schema column for column', (table) => {
    const local = Object.entries(getTableColumns(fitTables[table]));
    // Property name = column name = wire name.
    for (const [prop, col] of local) expect(col.name).toBe(prop);
    expect(local.map(([p]) => p).sort()).toEqual(Object.keys(fitnessRowSchemas[table].shape).sort());
  });

  it('the bundled migrations create those columns', async () => {
    const db = await testDb();
    for (const table of FITNESS_TABLES) {
      const cols = db.all<{ name: string }>(`select name from pragma_table_info('${table}')`);
      expect(cols.map((c) => c.name).sort()).toEqual(Object.keys(fitnessRowSchemas[table].shape).sort());
    }
  });

  it.each(FITNESS_TABLES)('a %s row round-trips through SQLite exactly', async (table) => {
    const { store } = await testStore();
    const row = sampleRow(table);
    expect(fitnessRowSchemas[table].safeParse(row).success).toBe(true);
    await store.write([{ table, op: 'upsert', row }]);
    expect(await store.rows(table)).toStrictEqual([row]);
    const [pending] = await store.outbox(10);
    expect(pending).toMatchObject({ table, id: row.id, op: 'insert', row, base_rev: null });
  });

  it('refuses a row the server would refuse, writing nothing', async () => {
    const { store } = await testStore();
    const good = sampleRow('fit_workouts');
    const bad = sampleRow('fit_workout_sets', { rpe: 11 });
    await expect(
      store.write([
        { table: 'fit_workouts', op: 'upsert', row: good },
        { table: 'fit_workout_sets', op: 'upsert', row: bad },
      ]),
    ).rejects.toThrow();
    expect(await store.rows('fit_workouts')).toEqual([]);
    expect(await store.pendingCount()).toBe(0);
  });
});
