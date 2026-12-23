import { eq } from 'drizzle-orm';
import { copyReferenceFoods, hasReferenceFoods, type ReferenceFile } from '../../src/db/reference-foods';
import { reference_foods, reference_stars } from '../../src/db/schema';
import { sqliteFile, testDb, usdaFile, type TestDb } from '../../test/db';

const food = (id: string, name: string, source: 'usda' | 'indb' = 'usda') => ({
  id,
  name,
  brand: null,
  barcode: null,
  serving_qty: 100,
  serving_unit: 'g',
  kcal_per_serving: 100,
  protein_g: 1,
  carb_g: 2,
  fat_g: 3,
  fiber_g: null,
  saturated_fat_g: null,
  trans_fat_g: null,
  cholesterol_mg: null,
  sodium_mg: null,
  sugar_g: null,
  nutrients: null,
  source,
});

/** A small file like the bundled one, with these foods (id → name). */
async function smallFile(version: string, foods: Record<string, string>): Promise<ReferenceFile> {
  const { db, path } = await sqliteFile();
  const columns = Object.keys(food('', ''));
  db.run(`create table foods (${columns.map((c) => (c === 'id' ? 'id text primary key' : c)).join()})`);
  for (const [id, name] of Object.entries(foods)) {
    db.run(
      `insert into foods (${columns.join()}) values (${columns.map(() => '?').join()})`,
      Object.values(food(id, name)),
    );
  }
  return { path, version, rows: Object.keys(foods).length };
}

const names = (db: TestDb) =>
  Object.fromEntries(
    db
      .select()
      .from(reference_foods)
      .all()
      .map((f) => [f.id, f.name]),
  );
const quick = () => Promise.resolve();

it('copies every bundled food, whole, and quickly', async () => {
  const db = await testDb();
  const file = await usdaFile();
  let pauses = 0;
  let longest = 0;
  let last = performance.now();
  const start = last;
  await copyReferenceFoods(db, file, async () => {
    pauses++;
    longest = Math.max(longest, performance.now() - last);
    await quick();
    last = performance.now();
  });
  const ms = performance.now() - start;
  // On the build machine: 110 to 140 ms in all, 13 at most without a pause.
  expect(pauses).toBe(Math.ceil(file.rows / 500));
  expect(longest).toBeLessThan(500);
  expect(ms).toBeLessThan(5000);
  expect(db.select().from(reference_foods).all()).toHaveLength(file.rows);
  expect(hasReferenceFoods(db, file.version)).toBe(true);
  const banana = db.select().from(reference_foods).where(eq(reference_foods.name, 'Bananas, raw')).get();
  expect(banana).toMatchObject({ kcal_per_serving: 89, serving_unit: 'g', source: 'usda' });
  expect(JSON.parse(banana!.nutrients!)).toMatchObject({ potassium: 358 });
});

it('a new file replaces the old one’s foods, and keeps INDB’s and the stars', async () => {
  const db = await testDb();
  await copyReferenceFoods(db, await smallFile('v1', { a: 'Apple', b: 'Bread', c: 'Corn' }), quick);
  db.insert(reference_foods)
    .values(food('i1', 'Poha', 'indb'))
    .run();
  db.insert(reference_stars)
    .values([{ food_id: 'a' }, { food_id: 'i1' }])
    .run();
  expect(hasReferenceFoods(db, 'v2')).toBe(false);

  await copyReferenceFoods(db, await smallFile('v2', { a: 'Apples, raw', b: 'Bread', d: 'Dates' }), quick);
  expect(names(db)).toEqual({ a: 'Apples, raw', b: 'Bread', d: 'Dates', i1: 'Poha' });
  expect(db.select().from(reference_stars).all()).toEqual([{ food_id: 'a' }, { food_id: 'i1' }]);
  expect(hasReferenceFoods(db, 'v2')).toBe(true);
});

it('killed halfway, it starts over next time and ends up whole', async () => {
  const db = await testDb();
  const all = Object.fromEntries(Array.from({ length: 1200 }, (_, i) => [`f${i}`, `Food ${i}`]));
  const file = await smallFile('v1', all);
  let batches = 0;
  await expect(
    copyReferenceFoods(db, file, async () => {
      if (++batches === 2) throw new Error('killed');
    }),
  ).rejects.toThrow('killed');
  expect(db.select().from(reference_foods).all()).toHaveLength(1000);
  expect(hasReferenceFoods(db, 'v1')).toBe(false);
  await copyReferenceFoods(db, file, quick);
  expect(names(db)).toEqual(all);
  expect(hasReferenceFoods(db, 'v1')).toBe(true);
});

it('a missing or cut-short file changes nothing and can be tried again', async () => {
  const db = await testDb();
  await copyReferenceFoods(db, await smallFile('v1', { a: 'Apple' }), quick);
  const { path } = await sqliteFile();
  await expect(copyReferenceFoods(db, { path, version: 'v2', rows: 2 }, quick)).rejects.toThrow();
  const short = { ...(await smallFile('v2', { a: 'Apple', b: 'Bread' })), rows: 3 };
  await expect(copyReferenceFoods(db, short, quick)).rejects.toThrow('incomplete');
  expect(names(db)).toEqual({ a: 'Apple' });
  expect(hasReferenceFoods(db, 'v1')).toBe(true);
  await copyReferenceFoods(db, { ...short, rows: 2 }, quick);
  expect(names(db)).toEqual({ a: 'Apple', b: 'Bread' });
});
