import { diaryDay } from '../../src/data/diary';
import { favoriteFoods, foodById } from '../../src/data/foods';
import { logFoods, toggleFavorite } from '../../src/data/actions';
import { pickFood } from '../../src/data/pick';
import { reference_foods, reference_stars } from '../../src/db/schema';
import { copyPhoneOnly, planCopy } from '../../src/move/phone-only';
import { readOldApp } from '../../src/move/old-app';
import { servingOptions } from '@macrotracker/shared';
import { testData } from '../../test/db';
import { oldApp } from '../../test/old-app';
import { sampleRow } from '../../test/rows';

/* Copying INDB's foods and the stars. Every food here is made up. */

async function setup() {
  const old = await oldApp();
  old.reference('usda', 'usda-1', 'Bananas', true);
  old.reference('indb', 'indb-1', 'Made-up curry', true);
  old.reference('indb', 'indb-2', 'Made-up flatbread');
  old.indb(true);
  const t = await testData();
  t.db
    .insert(reference_foods)
    .values({ ...(sampleRow('foods') as object), id: 'usda-1', name: 'Bananas', source: 'usda' } as never)
    .run();
  const stars = () =>
    t.db
      .select()
      .from(reference_stars)
      .all()
      .map((s) => s.food_id)
      .sort();
  return { ...t, old, from: () => readOldApp(old.db).phoneOnly, stars };
}

it('brings the names of diary entries, the foods and the stars, and syncs none of it', async () => {
  const t = await setup();
  await t.store.applyPull(
    [
      {
        table: 'log_entries',
        id: 'e1',
        rev: 1,
        changed_at: '2026-12-02T00:00:00.000Z',
        deleted: false,
        row: sampleRow('log_entries', { id: 'e1', food_id: 'indb-1' }),
      } as never,
    ],
    1,
  );
  const name = () => diaryDay(t.data, '2026-12-01').entries[0]!.name;
  expect(name()).toBe('Unknown Food');
  expect(planCopy(t.db, t.from())).toEqual({ foods: 2, stars: 2, removedHere: 0 });
  expect(copyPhoneOnly(t.data, t.from())).toEqual({ foods: 2, stars: 2, removedHere: 0 });
  expect(name()).toBe('Made-up curry');
  expect(favoriteFoods(t.data).map((f) => f.name)).toEqual(['Bananas', 'Made-up curry']);
  const food = foodById(t.data, 'indb-2')!;
  expect(food).toMatchObject({ source: 'indb', reference: true, is_favorite: false });
  await logFoods(t.data, [pickFood(food, servingOptions(food.serving_unit, [])[0]!, 100)]);
  expect((await t.store.rows('foods')).length).toBe(0);
  expect((await t.store.outbox(10)).map((o) => o.table)).toEqual(['log_entries']);
});

it('a second time adds nothing, and doesn’t put back a star taken away here', async () => {
  const t = await setup();
  copyPhoneOnly(t.data, t.from());
  await toggleFavorite(t.data, 'usda-1');
  expect(planCopy(t.db, t.from())).toEqual({ foods: 0, stars: 0, removedHere: 1 });
  expect(copyPhoneOnly(t.data, t.from())).toEqual({ foods: 0, stars: 0, removedHere: 1 });
  expect(t.stars()).toEqual(['indb-1']);
  // Switched off there and on again in between: still remembered.
  t.old.indb(false);
  copyPhoneOnly(t.data, t.from());
  await toggleFavorite(t.data, 'indb-1');
  t.old.indb(true);
  expect(planCopy(t.db, t.from())).toEqual({ foods: 0, stars: 0, removedHere: 2 });
  // A star that's new there is still copied.
  t.old.reference('indb', 'indb-2', 'Made-up flatbread', true);
  expect(copyPhoneOnly(t.data, t.from())).toEqual({ foods: 0, stars: 1, removedHere: 2 });
  expect(t.stars()).toEqual(['indb-2']);
});

it('a star that was here before the copy, and taken away after it, stays away', async () => {
  const t = await setup();
  await toggleFavorite(t.data, 'usda-1');
  expect(copyPhoneOnly(t.data, t.from()).stars).toBe(1);
  await toggleFavorite(t.data, 'usda-1');
  expect(planCopy(t.db, t.from())).toMatchObject({ stars: 0, removedHere: 1 });
});

it('is all or nothing', async () => {
  const t = await setup();
  t.db.run(
    `create trigger full before insert on reference_stars begin select raise(abort, 'disk full'); end`,
  );
  expect(() => copyPhoneOnly(t.data, t.from())).toThrow();
  expect(t.db.select().from(reference_foods).all()).toHaveLength(1);
  t.db.run('drop trigger full');
  expect(planCopy(t.db, t.from())).toEqual({ foods: 2, stars: 2, removedHere: 0 });
});

it('copies thousands', async () => {
  const t = await setup();
  for (let i = 0; i < 1200; i++) t.old.reference('indb', `many-${i}`, `Made-up dish ${i}`, true);
  expect(copyPhoneOnly(t.data, t.from())).toEqual({ foods: 1202, stars: 1202, removedHere: 0 });
});
