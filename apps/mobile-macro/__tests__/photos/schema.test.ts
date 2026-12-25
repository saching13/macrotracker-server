import { FITNESS_SYNC_SCHEMA, fitnessRowSchemas, type FitnessRow } from '@macrotracker/shared';
import { SqliteStore } from '@macrotracker/mobile-core/sync';
import { getTableColumns, type InferSelectModel } from 'drizzle-orm';
import { fit_progress_photos } from '../../src/photos/db/schema';
import { photoDomain } from '../../src/photos/domain';
import { photoRow, photosDb } from '../../test/photo-kit';

/* The photos' table against the server's rows, as ../db/schema.test.ts has the diary's. */

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Stored<R> = { [K in keyof R]-?: Exclude<R[K], undefined> };
const sameTypes: Same<
  InferSelectModel<typeof fit_progress_photos>,
  Stored<FitnessRow<'fit_progress_photos'>>
> = true;

it('mirrors the shared row schema, and the migrations create it', async () => {
  expect(sameTypes).toBe(true);
  expect(photoDomain.schemaVersion).toBe(FITNESS_SYNC_SCHEMA.max);
  const wire = Object.keys(fitnessRowSchemas.fit_progress_photos.shape).sort();
  const local = Object.entries(getTableColumns(fit_progress_photos));
  for (const [prop, col] of local) expect(col.name).toBe(prop);
  expect(local.map(([p]) => p).sort()).toEqual(wire);
  const db = await photosDb();
  const cols = db.all<{ name: string }>(`select name from pragma_table_info('fit_progress_photos')`);
  expect(cols.map((c) => c.name).sort()).toEqual(wire);
});

it('a row round-trips through SQLite exactly', async () => {
  const store = new SqliteStore(await photosDb(), photoDomain, { uuid: () => crypto.randomUUID() });
  const row = photoRow(1, { pose: 'other', note: 'morning' });
  await store.write([{ table: 'fit_progress_photos', op: 'upsert', row }]);
  expect(await store.rows('fit_progress_photos')).toStrictEqual([row]);
});
