import type { SyncRow } from '@macrotracker/shared';
import {
  deleteEntry,
  logFoods,
  restoreEntry,
  saveFood,
  archiveFood,
  updateEntry,
} from '../../src/data/actions';
import { diaryDay, diaryWeek, targetsOn } from '../../src/data/diary';
import { foodById, recentFoods, servingOf } from '../../src/data/foods';
import { pickFood, pickNewFood, pickQuick, pickRecipe } from '../../src/data/pick';
import { listRecipes } from '../../src/data/recipes';
import type { FoodInput } from '../../src/data/types';
import { reference_foods } from '../../src/db/schema';
import { testData } from '../../test/db';
import { sampleRow } from '../../test/rows';

/* Logging, changing and reading the diary. Tuesday, December 1, 2026, at noon, wherever the tests run. */

const NOON = new Date(2026, 11, 1, 12, 5, 30);
const TODAY = '2026-12-01';
const at = (now: Date) => testData(() => now);

const cup = { label: 'cup', base_amount: 80, named: true };
const OATS: FoodInput = {
  name: 'Oats',
  serving_qty: 100,
  serving_unit: 'g',
  kcal_per_serving: 380,
  protein_g: 13,
  carb_g: 60,
  fat_g: 7,
  servings: [{ label: 'cup', base_amount: 80 }],
};

type T = Awaited<ReturnType<typeof testData>>;
const put = (t: T, table: Parameters<typeof sampleRow>[0], over: Record<string, unknown>) =>
  t.store.write([{ table, op: 'upsert', row: sampleRow(table, over) }]);
const entries = async (t: T) => (await t.store.rows('log_entries')) as SyncRow<'log_entries'>[];

describe('logging', () => {
  it('saves everything picked in one write, at one time, in the order picked', async () => {
    const t = await at(NOON);
    const oats = foodById(t.data, await saveFood(t.data, OATS))!;
    await put(t, 'recipes', { id: 'r1' });
    t.writes.length = 0;
    const ids = await logFoods(
      t.data,
      [
        pickFood(oats, cup, 1.5),
        pickRecipe(listRecipes(t.data)[0]!, 1),
        pickQuick({ kcal: 250, protein_g: 0, carb_g: 0, fat_g: 0 }),
      ],
      { date: TODAY, time: '08:15' },
    );
    expect(t.writes).toHaveLength(1);
    const day = diaryDay(t.data, TODAY);
    expect(day.entries.map((e) => e.id)).toEqual(ids);
    expect(day.entries).toMatchObject([
      { kind: 'food', name: 'Oats', time: '08:15', amount: 1.5, unit: 'cup', quantity: 120, kcal: 456 },
      { kind: 'recipe', name: 'Porridge', amount: 1, unit: 'serving', kcal: 380, protein_g: 13 },
      { kind: 'quick', name: 'Quick Add', amount: null, unit: null, kcal: 250 },
    ]);
    expect(day.totals.kcal).toBe(456 + 380 + 250);
    expect((await entries(t)).map((e) => e.meal)).toEqual(['breakfast', 'breakfast', 'breakfast']);
  });

  it('saves none when one can’t be', async () => {
    const t = await at(NOON);
    const good = pickQuick({ kcal: 100, protein_g: 0, carb_g: 0, fat_g: 0 });
    for (const bad of [
      { ...good, kcal: Number.NaN },
      { ...good, kcal: 0 },
      { ...good, kind: 'food' as const, food_id: 'f', quantity: 0 },
      { ...good, food_id: 'not a valid id!' },
    ]) {
      await expect(logFoods(t.data, [good, bad])).rejects.toThrow();
    }
    await expect(logFoods(t.data, [good], { date: '2026-02-30' })).rejects.toThrow('Not a date');
    await expect(logFoods(t.data, [good], { time: '8:00' })).rejects.toThrow('Not a time');
    expect(await entries(t)).toEqual([]);
    expect(await t.store.pendingCount()).toBe(0);
  });

  it('never picks an amount of 0', () => {
    const food = { ...OATS };
    for (const n of [0, -1, Number.NaN, Infinity]) {
      expect(() => pickNewFood(food, cup, n)).toThrow('more than 0');
    }
    expect(() => pickNewFood({ ...food, serving_qty: 0 }, cup, 1)).toThrow('no serving size');
  });

  it('uses an own food with the product’s barcode only when it counts in the same unit', async () => {
    const t = await at(NOON);
    const barcode = '036000291452';
    const bar = await saveFood(t.data, {
      ...OATS,
      name: 'My snack',
      barcode,
      serving_qty: 1,
      serving_unit: 'bar',
      kcal_per_serving: 160,
      servings: [],
    });
    const product: FoodInput = { ...OATS, name: 'Bar', barcode, kcal_per_serving: 400, servings: [] };
    const grams = { label: 'g', base_amount: 1, named: false };
    await logFoods(t.data, [pickNewFood(product, grams, 40)]);
    await logFoods(t.data, [pickNewFood(product, grams, 40)]);
    const [a, b] = await entries(t);
    expect(a!.food_id).not.toBe(bar);
    expect(b!.food_id).toBe(a!.food_id); // the one saved the first time
    expect(foodById(t.data, a!.food_id!)).toMatchObject({ name: 'Bar', serving_unit: 'g', source: 'off' });
    const [recent] = recentFoods(t.data);
    expect((recent!.food.kcal_per_serving / recent!.food.serving_qty) * recent!.amount).toBe(160);
    expect(foodById(t.data, bar)).toMatchObject({ serving_unit: 'bar', kcal_per_serving: 160 });
  });

  it('without a day, logs to the local date at that moment, not when Log Food was opened', async () => {
    let now = new Date(2026, 11, 1, 23, 59, 50);
    const t = await testData(() => now);
    const item = pickQuick({ kcal: 100, protein_g: 0, carb_g: 0, fat_g: 0 });
    await logFoods(t.data, [item]);
    now = new Date(2026, 11, 2, 0, 0, 10);
    await logFoods(t.data, [item]);
    expect((await entries(t)).map((e) => [e.local_date, e.logged_time, e.meal]).sort()).toEqual([
      ['2026-12-01', '23:59', 'snack'],
      ['2026-12-02', '00:00', 'snack'],
    ]);
  });

  it('puts another day’s food at midday when no time is given', async () => {
    const t = await at(NOON);
    await logFoods(t.data, [pickQuick({ kcal: 1, protein_g: 0, carb_g: 0, fat_g: 0 })], {
      date: '2026-11-30',
    });
    expect(diaryDay(t.data, '2026-11-30').entries).toMatchObject([{ time: '12:00' }]);
  });

  it('saves a food from Open Food Facts with its entry, once', async () => {
    const t = await at(NOON);
    const bar: FoodInput = { ...OATS, name: 'Bar', barcode: '0036000291452', nutrients: { iron: 2 } };
    await logFoods(t.data, [
      pickNewFood(bar, cup, 1),
      pickNewFood({ ...bar, barcode: '036000291452' }, cup, 2),
    ]);
    expect(t.writes).toHaveLength(1);
    // Scanned again later, in the other form.
    await logFoods(t.data, [pickNewFood({ ...bar, barcode: '036000291452' }, cup, 3)]);
    const saved = (await t.store.rows('foods')) as SyncRow<'foods'>[];
    expect(saved).toMatchObject([{ name: 'Bar', source: 'off', nutrients: '{"iron":2}' }]);
    expect((await entries(t)).map((e) => e.food_id)).toEqual([saved[0]!.id, saved[0]!.id, saved[0]!.id]);
  });
});

describe('changing an entry', () => {
  const logged = async () => {
    const t = await at(NOON);
    const id = await saveFood(t.data, OATS);
    const [entry] = await logFoods(t.data, [pickFood(foodById(t.data, id)!, cup, 1.5)], {
      date: TODAY,
      time: '08:15',
    });
    return { ...t, food: id, entry: entry!, row: async () => (await entries(t))[0]! };
  };

  it('its time alone changes nothing else, even if the food has changed or gone since', async () => {
    const t = await logged();
    const before = await t.row();
    await saveFood(t.data, { ...OATS, name: 'Rolled Oats', kcal_per_serving: 1 }, t.food);
    expect(await updateEntry(t.data, t.entry, { time: '18:40' })).toBe(true);
    expect(await t.row()).toStrictEqual({ ...before, logged_time: '18:40', meal: 'dinner' });
    await t.store.write([{ table: 'foods', op: 'delete', id: t.food }]);
    await updateEntry(t.data, t.entry, { time: '12:00' });
    expect(await t.row()).toStrictEqual({ ...before, logged_time: '12:00', meal: 'lunch' });
    expect(diaryDay(t.data, TODAY).entries).toMatchObject([
      { name: 'Unknown Food', missing: true, amount: 1.5, unit: 'cup', kcal: 456 },
    ]);
  });

  it('a new amount scales the entry’s own macros, not the food’s of today', async () => {
    const t = await logged();
    await saveFood(t.data, { ...OATS, kcal_per_serving: 1 }, t.food);
    await updateEntry(t.data, t.entry, { amount: 3 });
    expect(await t.row()).toMatchObject({
      serving_amount: 3,
      quantity: 240,
      kcal: 912,
      protein_g: 31.2,
      logged_time: '08:15',
    });
    for (const amount of [0, -2, Number.NaN]) {
      await expect(updateEntry(t.data, t.entry, { amount })).rejects.toThrow('more than 0');
    }
    expect((await t.row()).kcal).toBe(912);
  });

  // The current app removes its old Apple Health record only for edits made in it. An edit from here
  // that cleared the marker would make it send the meal a second time.
  it('writes nothing when nothing changed, and never clears that the current app sent it to Health', async () => {
    const t = await logged();
    await t.store.write([
      { table: 'log_entries', op: 'upsert', row: { ...(await t.row()), health_uuid: 'h1' } },
    ]);
    t.writes.length = 0;
    await updateEntry(t.data, t.entry, { time: '08:15', amount: 1.5, date: TODAY });
    expect(t.writes).toEqual([]);
    expect((await t.row()).health_uuid).toBe('h1');
    await updateEntry(t.data, t.entry, { amount: 1 });
    await updateEntry(t.data, t.entry, { time: '19:00', date: '2026-11-30' });
    expect(await t.row()).toMatchObject({ health_uuid: 'h1', serving_amount: 1, logged_time: '19:00' });
  });

  it('an entry without a saved time or serving keeps its place, and its quantity is its amount', async () => {
    const t = await at(NOON);
    await put(t, 'log_entries', {
      id: 'old',
      created_at: new Date(2026, 11, 1, 9, 20).toISOString(),
      logged_time: null,
      serving_label: null,
      serving_amount: null,
      quantity: 80,
      kcal: 100,
    });
    expect(diaryDay(t.data, TODAY).entries).toMatchObject([{ time: '09:20', amount: 80 }]);
    await updateEntry(t.data, 'old', { date: '2026-11-30' });
    expect(diaryDay(t.data, '2026-11-30').entries).toMatchObject([{ time: '09:20', kcal: 100 }]);
    await updateEntry(t.data, 'old', { amount: 40 });
    expect(await entries(t)).toMatchObject([{ quantity: 40, kcal: 50, serving_amount: null }]);
  });

  it('a quick add takes macros, and other entries don’t', async () => {
    const t = await logged();
    const [quick] = await logFoods(t.data, [pickQuick({ kcal: 100, protein_g: 0, carb_g: 0, fat_g: 0 })]);
    const macros = { kcal: 90, protein_g: 1, carb_g: 2, fat_g: 3 };
    await updateEntry(t.data, quick!, { macros });
    expect((await entries(t)).find((e) => e.id === quick)).toMatchObject(macros);
    await expect(updateEntry(t.data, quick!, { amount: 2 })).rejects.toThrow('no amount');
    await expect(updateEntry(t.data, t.entry, { macros })).rejects.toThrow('quick add');
  });

  it('one logged as 0 is worked out from its food', async () => {
    const t = await logged();
    await t.store.write([
      {
        table: 'log_entries',
        op: 'upsert',
        row: {
          ...(await t.row()),
          quantity: 0,
          serving_amount: 0,
          kcal: 0,
          protein_g: 0,
          carb_g: 0,
          fat_g: 0,
        },
      },
    ]);
    await updateEntry(t.data, t.entry, { amount: 1 });
    expect(await t.row()).toMatchObject({ quantity: 80, serving_amount: 1, kcal: 304 });
  });

  it('deletes, and Undo brings back the same entry', async () => {
    const t = await logged();
    const before = await t.row();
    const gone = await deleteEntry(t.data, t.entry);
    expect(diaryDay(t.data, TODAY).entries).toEqual([]);
    expect(await updateEntry(t.data, t.entry, { time: '10:00' })).toBe(false);
    expect(await deleteEntry(t.data, t.entry)).toBeNull();
    await restoreEntry(t.data, gone!);
    expect(await t.row()).toStrictEqual(before);
  });
});

describe('reading a day', () => {
  it('orders by time, and guesses it for entries from before times were kept', async () => {
    const t = await at(NOON);
    const created = '2026-11-20T10:00:00Z'; // not made on the day it's on
    await put(t, 'log_entries', { id: 'late', logged_time: '21:00' });
    await put(t, 'log_entries', { id: 'lunch', logged_time: null, meal: 'lunch', created_at: created });
    await put(t, 'log_entries', { id: 'odd', logged_time: null, meal: 'brunch', created_at: created });
    expect(diaryDay(t.data, TODAY).entries.map((e) => [e.id, e.time])).toEqual([
      ['odd', '12:00'],
      ['lunch', '12:30'],
      ['late', '21:00'],
    ]);
  });

  it('names an entry without a food by its label, as imported days have', async () => {
    const t = await at(NOON);
    const none = { food_id: null, recipe_id: null, serving_amount: null };
    await put(t, 'log_entries', { id: 'i', ...none, serving_label: 'Imported from MacroFactor' });
    await put(t, 'log_entries', { id: 'q', ...none, serving_label: null });
    await put(t, 'log_entries', { id: 'b', ...none, serving_label: ' ' });
    const named = Object.fromEntries(diaryDay(t.data, TODAY).entries.map((e) => [e.id, e]));
    expect(named.i).toMatchObject({ name: 'Imported from MacroFactor', kind: 'quick', unit: null });
    expect(named.q!.name).toBe('Quick Add');
    expect(named.b!.name).toBe('Quick Add');
  });

  it('names a hidden food, a reference food, and says so when one is still being copied in', async () => {
    const t = await at(NOON);
    const id = await saveFood(t.data, OATS);
    await archiveFood(t.data, id);
    await put(t, 'log_entries', { id: 'a', food_id: id, logged_time: '08:00' });
    await put(t, 'log_entries', { id: 'b', food_id: 'usda1', logged_time: '09:00' });
    t.data.loadingFoods = true;
    const names = () => diaryDay(t.data, TODAY).entries.map((e) => e.name);
    expect(names()).toEqual(['Oats', 'Loading…']);
    t.db
      .insert(reference_foods)
      .values({
        id: 'usda1',
        name: 'Bananas, raw',
        serving_qty: 100,
        serving_unit: 'g',
        kcal_per_serving: 89,
        protein_g: 1,
        carb_g: 23,
        fat_g: 0,
        source: 'usda',
      })
      .run();
    t.data.loadingFoods = false;
    expect(names()).toEqual(['Oats', 'Bananas, raw']);
  });

  it('takes the latest targets that had begun, for every day or this weekday', async () => {
    const t = await at(NOON);
    const target = (id: string, over: object) => put(t, 'targets', { id, ...over });
    await target('nov', { effective_date: '2026-11-01', kcal: 1900 });
    await target('dec', { effective_date: '2026-12-01', kcal: 2000 });
    // Two from the same check-in on the 3rd: Saturdays are higher; a later one that day wins.
    await target('all', { effective_date: '2026-12-03', kcal: 2100, generated_at: '2026-12-03T08:00:00Z' });
    await target('sat', {
      effective_date: '2026-12-03',
      kcal: 2600,
      weekday: 6,
      generated_at: '2026-12-03T09:00:00Z',
    });
    const kcal = (date: string) => targetsOn(t.data, date)?.kcal ?? null;
    expect(
      ['2026-10-31', '2026-11-30', '2026-12-02', '2026-12-04', '2026-12-05', '2026-12-06'].map(kcal),
    ).toEqual([null, 1900, 2000, 2100, 2600, 2100]);
    expect(targetsOn(t.data, '2026-12-05')).toMatchObject({ weekday: 6, effective_date: '2026-12-03' });
  });

  it('gives the week Monday to Sunday, with progress and days marked partial', async () => {
    const t = await at(NOON);
    await put(t, 'targets', { effective_date: '2026-12-01', kcal: 2000 });
    await put(t, 'log_entries', { local_date: '2026-12-01', kcal: 500 });
    await put(t, 'log_entries', { local_date: '2026-12-01', kcal: 500 });
    await put(t, 'log_entries', { local_date: '2026-12-07', kcal: 9 });
    await put(t, 'app_meta', { value: '["2026-12-01"]' });
    for (const day of ['2026-11-30', '2026-12-06']) {
      const week = diaryWeek(t.data, day);
      expect(week.map((d) => d.date)).toEqual([
        '2026-11-30',
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
        '2026-12-05',
        '2026-12-06',
      ]);
      expect(week[0]).toMatchObject({ progress: null, targets: null, entries: 0 });
      expect(week[1]).toMatchObject({ progress: 0.5, entries: 2, partial: true });
      expect(week[2]).toMatchObject({ progress: 0, entries: 0, partial: false });
    }
    await put(t, 'app_meta', { value: 'not json' });
    expect(diaryDay(t.data, TODAY).partial).toBe(false);
  });
});

it('Recent has each food at each amount once, latest first, without hidden or unknown foods', async () => {
  const t = await at(NOON);
  const oats = await saveFood(t.data, OATS);
  const old = await saveFood(t.data, { ...OATS, name: 'Old' });
  const log = (i: number, over: object) =>
    put(t, 'log_entries', { created_at: `2026-12-01T0${i}:00:00Z`, food_id: oats, ...over });
  await log(1, { serving_amount: 1, quantity: 80 });
  await log(2, { serving_amount: 2, quantity: 160 });
  await log(3, { serving_amount: 1, quantity: 80 });
  await log(4, { food_id: old });
  await log(5, { food_id: 'nowhere' });
  await log(6, { food_id: null });
  await log(7, { serving_label: 'bowl', serving_amount: 2, quantity: 500 });
  await log(8, { serving_label: null, serving_amount: null, quantity: 30 });
  await archiveFood(t.data, old);
  expect(recentFoods(t.data).map((r) => [r.food.name, r.amount, r.option])).toEqual([
    ['Oats', 30, { label: 'g', base_amount: 1, named: false }],
    // A serving the food no longer has.
    ['Oats', 2, { label: 'bowl', base_amount: 250, named: true }],
    ['Oats', 1, cup],
    ['Oats', 2, cup],
  ]);
  expect(recentFoods(t.data, 1)).toHaveLength(1);
});

it('Recent leaves out amounts in a unit the food no longer has', async () => {
  const t = await at(NOON);
  const id = await saveFood(t.data, { ...OATS, servings: [] });
  const log = (i: number, over: object) =>
    put(t, 'log_entries', { created_at: `2026-12-01T0${i}:00:00Z`, food_id: id, ...over });
  await log(1, { serving_label: 'g', serving_amount: 40, quantity: 40 });
  await log(2, { serving_label: 'oz', serving_amount: 2, quantity: 2 * 28.349523125 });
  const shown = () => recentFoods(t.data).map((r) => [r.amount, r.option.label]);
  expect(shown()).toEqual([
    [2, 'oz'],
    [40, 'g'],
  ]);
  // Another serving size alone changes no amount.
  await saveFood(t.data, { ...OATS, serving_qty: 50, servings: [] }, id);
  expect(shown()).toHaveLength(2);
  // Sync could still bring it as 1 bar.
  const [row] = await t.store.rows('foods');
  await put(t, 'foods', { ...row, serving_qty: 1, serving_unit: 'bar' });
  expect(shown()).toEqual([]);
  await log(3, { serving_label: 'bar', serving_amount: 2, quantity: 2 });
  expect(shown()).toEqual([[2, 'bar']]);
  // A picked one that no longer fits starts over at the food's default.
  const entry = { quantity: 40, serving_label: 'g', serving_amount: 40 };
  expect(servingOf(foodById(t.data, id)!, entry)).toEqual({
    option: { label: 'bar', base_amount: 1, named: false },
    amount: 1,
  });
  // And back: 2 bars aren't 2 g.
  await put(t, 'foods', { ...row, serving_qty: 100, serving_unit: 'g' });
  expect(shown()).toEqual([
    [2, 'oz'],
    [40, 'g'],
  ]);
});
