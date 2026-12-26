import type { SyncRow } from '@macrotracker/shared';
import {
  archiveFood,
  archiveRecipe,
  saveFood,
  saveRecipe,
  setDiaryHours,
  setUnits,
  toggleFavorite,
} from '../../src/data/actions';
import { pickFood, pickNewFood, pickQuick, pickRecipe } from '../../src/data/pick';
import {
  deletedPicks,
  favoriteFoods,
  foodByBarcode,
  foodById,
  myFoods,
  searchFoods,
} from '../../src/data/foods';
import { listRecipes, recipeById } from '../../src/data/recipes';
import type { Food, FoodInput } from '../../src/data/types';
import { copyReferenceFoods } from '../../src/db/reference-foods';
import { reference_foods, reference_stars } from '../../src/db/schema';
import { readPref } from '../../src/prefs/prefs';
import { testData, usdaFile } from '../../test/db';
import { sampleRow } from '../../test/rows';

const food = (name: string, over: Partial<FoodInput> = {}): FoodInput => ({
  name,
  serving_qty: 100,
  serving_unit: 'g',
  kcal_per_serving: 200,
  protein_g: 10,
  carb_g: 20,
  fat_g: 5,
  ...over,
});
type T = Awaited<ReturnType<typeof testData>>;
const reference = (t: T, id: string, name: string) => {
  t.db
    .insert(reference_foods)
    .values({ ...food(name), id, source: 'usda', nutrients: null } as typeof reference_foods.$inferInsert)
    .run();
  t.data.changed(['reference_foods']);
};
const names = (list: { name: string }[]) => list.map((f) => f.name);

describe('own foods', () => {
  it('saves what was typed, with what’s unknown left unknown', async () => {
    const t = await testData();
    const id = await saveFood(t.data, food('  Granola ', { brand: ' ', barcode: '123', nutrients: {} }));
    expect(await t.store.rows('foods')).toEqual([
      {
        id,
        name: 'Granola',
        brand: null,
        barcode: '123',
        serving_qty: 100,
        serving_unit: 'g',
        kcal_per_serving: 200,
        protein_g: 10,
        carb_g: 20,
        fat_g: 5,
        fiber_g: null,
        saturated_fat_g: null,
        trans_fat_g: null,
        cholesterol_mg: null,
        sodium_mg: null,
        sugar_g: null,
        source: 'custom',
        is_favorite: 0,
        archived: 0,
        nutrients: null,
      },
    ]);
    await expect(saveFood(t.data, food(' '))).rejects.toThrow('Enter a name.');
    await expect(saveFood(t.data, food('X', { serving_qty: 0 }))).rejects.toThrow('more than 0');
  });

  it('editing keeps its star, source and the servings that stay', async () => {
    const t = await testData();
    const id = await saveFood(
      t.data,
      food('Bar', {
        source: 'off',
        servings: [
          { label: 'bar', base_amount: 40 },
          { label: 'box', base_amount: 240 },
        ],
      }),
    );
    await toggleFavorite(t.data, id);
    const [bar] = foodById(t.data, id)!.servings;
    await saveFood(
      t.data,
      food('Bar 2', {
        servings: [
          { label: 'half', base_amount: 20 },
          { label: 'bar', base_amount: 42 },
        ],
      }),
      id,
    );
    const saved = foodById(t.data, id)!;
    expect(saved).toMatchObject({ name: 'Bar 2', source: 'off', is_favorite: true, reference: false });
    expect(saved.servings).toEqual([
      { id: expect.any(String) as string, label: 'half', base_amount: 20 },
      { ...bar, base_amount: 42 },
    ]);
    expect(await t.store.rows('food_servings')).toHaveLength(2);
  });

  it('keeps its unit, which past entries and recipes are counted in; its serving size can change', async () => {
    const t = await testData();
    const id = await saveFood(t.data, food('Bar'));
    const change = saveFood(t.data, food('Bar', { serving_qty: 1, serving_unit: 'bar' }), id);
    await expect(change).rejects.toThrow('unit can’t change');
    await saveFood(t.data, food('Bar', { serving_qty: 50 }), id);
    expect(foodById(t.data, id)).toMatchObject({ serving_qty: 50, serving_unit: 'g' });
  });

  describe('saved from a form', () => {
    /** A saved food keeps its own source, so an input needn't say it. */
    const asSaved = (f: Food) => ({ ...f, source: 'custom' as const });
    /** A bar of 200 kcal in 100 g, opened in a form; then `there` happens on another device, and `here` is saved. */
    const both = async (
      there: Partial<FoodInput>,
      here: Partial<FoodInput> | ((opened: Food) => Partial<FoodInput>),
    ) => {
      const t = await testData();
      const servings = [
        { label: 'bar', base_amount: 40 },
        { label: 'box', base_amount: 240 },
      ];
      const id = await saveFood(t.data, food('Bar', { servings, nutrients: { iron: 1, zinc: 2 } }));
      const opened = asSaved(foodById(t.data, id)!);
      await saveFood(t.data, { ...opened, ...there }, id);
      await saveFood(
        t.data,
        { ...opened, ...(typeof here === 'function' ? here(opened) : here) },
        id,
        opened,
      );
      return foodById(t.data, id)!;
    };
    const sizes = (f: { servings?: FoodInput['servings'] }) =>
      Object.fromEntries(f.servings!.map((s) => [s.label, s.base_amount]));

    it('only what changed in it is written over what synced meanwhile', async () => {
      const saved = await both(
        {
          kcal_per_serving: 250,
          brand: 'Mill',
          nutrients: { iron: 5, zinc: 2, calcium: 9 },
          servings: [
            { label: 'bar', base_amount: 42 },
            { label: 'bite', base_amount: 10 },
          ],
        },
        { name: 'Oat Bar', fat_g: 6, nutrients: { iron: 1, magnesium: 3 } },
      );
      expect(saved).toMatchObject({ name: 'Oat Bar', brand: 'Mill', kcal_per_serving: 250, fat_g: 6 });
      expect(saved.nutrients).toEqual({ iron: 5, calcium: 9, magnesium: 3 });
      expect(sizes(saved)).toEqual({ bar: 42, bite: 10 });
    });

    it('only servings it showed are removed; a renamed one keeps the size it has now', async () => {
      const saved = await both(
        {
          servings: [
            { label: 'bar', base_amount: 40 },
            { label: 'box', base_amount: 250 },
            { label: 'bite', base_amount: 10 },
          ],
        },
        // Loses its bar, and calls its box a crate.
        ({ servings }) => ({ servings: [{ ...servings[1]!, label: 'crate' }] }),
      );
      expect(sizes(saved)).toEqual({ crate: 250, bite: 10 });
    });

    it('a serving changed here stays, though another device removed it', async () => {
      const saved = await both({ servings: [] }, ({ servings }) => ({
        servings: [{ ...servings[0]!, base_amount: 45 }, servings[1]!],
      }));
      expect(sizes(saved)).toEqual({ bar: 45 });
    });

    it('a number typed for 100 g is still for 100 g when the serving became 50 g', async () => {
      const saved = await both({ serving_qty: 50, kcal_per_serving: 100, fat_g: 2.5 }, { protein_g: 12 });
      expect(saved).toMatchObject({ serving_qty: 50, kcal_per_serving: 100, fat_g: 2.5, protein_g: 6 });
    });

    it('with two new serving sizes, the form’s label is saved whole', async () => {
      const saved = await both({ serving_qty: 50, kcal_per_serving: 100 }, { serving_qty: 30 });
      expect(saved).toMatchObject({ serving_qty: 30, kcal_per_serving: 200, protein_g: 10 });
    });

    it('when sync brought another unit, only the name and the like can be saved', async () => {
      const t = await testData();
      const id = await saveFood(t.data, food('Bar'));
      const opened = asSaved(foodById(t.data, id)!);
      const [row] = await t.store.rows('foods');
      const web = { ...(row as SyncRow<'foods'>), serving_unit: 'bar', serving_qty: 1 };
      await t.data.write([{ table: 'foods', op: 'upsert', row: web }]);
      await saveFood(t.data, { ...opened, name: 'Oat Bar' }, id, opened);
      expect(foodById(t.data, id)).toMatchObject({ name: 'Oat Bar', serving_unit: 'bar', serving_qty: 1 });
      const typed = saveFood(t.data, { ...opened, kcal_per_serving: 5 }, id, opened);
      await expect(typed).rejects.toThrow('changed on another device');
    });
  });

  it('a deleted one leaves every list but still has its name, and can come back', async () => {
    const t = await testData();
    const id = await saveFood(t.data, food('Secret Sauce', { barcode: '4006381333931' }));
    await toggleFavorite(t.data, id);
    const lists = () => [
      names(myFoods(t.data)),
      names(favoriteFoods(t.data)),
      names(searchFoods(t.data, 'sauce').foods),
      names([foodByBarcode(t.data, '4006381333931') ?? []].flat()),
    ];
    expect(lists()).toEqual(Array(4).fill(['Secret Sauce']));
    await archiveFood(t.data, id);
    expect(lists()).toEqual([[], [], [], []]);
    expect(foodById(t.data, id)).toMatchObject({ name: 'Secret Sauce', archived: true });
    await archiveFood(t.data, id, false);
    expect(lists()).toEqual(Array(4).fill(['Secret Sauce']));
  });

  it('finds a US product by either form of its number', async () => {
    const t = await testData();
    await saveFood(t.data, food('Tissues', { barcode: '036000291452' }));
    expect(foodByBarcode(t.data, '0036000291452')?.name).toBe('Tissues');
    expect(foodByBarcode(t.data, '036000291452')?.name).toBe('Tissues');
    expect(foodByBarcode(t.data, '36000291452')).toBeNull();
  });
});

describe('reference foods', () => {
  it('a star stays on this phone, and shows in Favorites and search', async () => {
    const t = await testData();
    reference(t, 'u1', 'Apples, raw');
    reference(t, 'u2', 'Apple');
    await saveFood(t.data, food('Zucchini Bread'));
    expect(names(searchFoods(t.data, 'apple').foods)).toEqual(['Apple', 'Apples, raw']);
    t.writes.length = 0;
    expect(await toggleFavorite(t.data, 'u1')).toBe(true);
    expect(names(searchFoods(t.data, 'apple').foods)).toEqual(['Apples, raw', 'Apple']);
    expect(favoriteFoods(t.data)).toMatchObject([{ id: 'u1', is_favorite: true, reference: true }]);
    expect(t.writes).toEqual([]);
    expect(await toggleFavorite(t.data, 'u1')).toBe(false);
    expect(t.db.select().from(reference_stars).all()).toEqual([]);
  });

  it('can’t be edited or deleted', async () => {
    const t = await testData();
    reference(t, 'u1', 'Apple');
    await expect(saveFood(t.data, food('Mine'), 'u1')).rejects.toThrow('can’t be edited');
    await expect(archiveFood(t.data, 'u1')).rejects.toThrow('can’t be deleted');
    expect(await t.store.rows('foods')).toEqual([]);
  });
});

it('searching over every USDA food stays quick', async () => {
  const t = await testData();
  await copyReferenceFoods(t.db, await usdaFile(), () => Promise.resolve());
  t.data.changed(['reference_foods']);
  await saveFood(t.data, food('My Banana Bread'));
  const time = <R>(run: () => R): [R, number] => {
    const start = performance.now();
    const r = run();
    return [r, performance.now() - start];
  };
  const [first, cold] = time(() => searchFoods(t.data, 'b'));
  const warm = ['ba', 'ban', 'banana', 'banana bread', 'whole milk', 'chicken breast'].map(
    (q) => time(() => searchFoods(t.data, q))[1],
  );
  const [typo, corrected] = time(() => searchFoods(t.data, 'bananna'));
  const [, starred] = time(() => {
    t.db.insert(reference_stars).values({ food_id: first.foods[0]!.id }).run();
    t.data.changed(['reference_stars']);
    return searchFoods(t.data, 'b');
  });
  // On the build machine: 54 ms the first time, then 8 at most; 46 for a typo; 14 after a star.
  expect(Math.max(cold, corrected, starred)).toBeLessThan(1500);
  expect(names(searchFoods(t.data, 'banana').foods)).toEqual(
    expect.arrayContaining(['Bananas, raw', 'My Banana Bread']),
  );
  expect(typo.corrected).toBe('banana');
  // Generous, for a busy machine: it's to catch reading the whole table for each letter.
  expect(Math.max(...warm)).toBeLessThan(250);
});

describe('recipes', () => {
  const kitchen = async () => {
    const t = await testData(() => new Date('2026-12-01T10:00:00Z'));
    const oats = await saveFood(t.data, food('Oats'));
    const milk = await saveFood(t.data, food('Milk', { serving_unit: 'ml', kcal_per_serving: 60 }));
    return { ...t, oats, milk };
  };

  it('adds up its ingredients, the same food twice too', async () => {
    const t = await kitchen();
    const items = [
      { food_id: t.oats, quantity: 50 },
      { food_id: t.milk, quantity: 200 },
      { food_id: t.oats, quantity: 30 },
    ];
    const id = await saveRecipe(t.data, { name: 'Porridge', servings: 2, items });
    const saved = recipeById(t.data, id)!;
    expect(saved).toMatchObject({ total_kcal: 280, servings: 2, total_weight_g: 80, archived: false });
    expect(saved.items.map((i) => [i.food?.name, i.quantity])).toEqual([
      ['Oats', 50],
      ['Milk', 200],
      ['Oats', 30],
    ]);
  });

  it('renaming leaves the totals alone, even with an ingredient that isn’t here', async () => {
    const t = await kitchen();
    const items = [{ food_id: t.oats, quantity: 100 }];
    const id = await saveRecipe(t.data, { name: 'Oats', servings: 1, items });
    await t.store.write([{ table: 'foods', op: 'delete', id: t.oats }]);
    await saveRecipe(t.data, { name: 'Overnight Oats', servings: 4 }, id);
    expect(recipeById(t.data, id)).toMatchObject({
      name: 'Overnight Oats',
      servings: 4,
      total_kcal: 200,
      items: [{ food: null, quantity: 100 }],
    });
    await expect(saveRecipe(t.data, { name: 'X', servings: 1, items }, id)).rejects.toThrow(
      'isn’t on this phone',
    );
  });

  it('changing the ingredients keeps the rows that stay', async () => {
    const t = await kitchen();
    const id = await saveRecipe(t.data, {
      name: 'P',
      servings: 1,
      items: [
        { food_id: t.oats, quantity: 50 },
        { food_id: t.milk, quantity: 100 },
      ],
    });
    const before = (await t.store.rows('recipe_items')) as SyncRow<'recipe_items'>[];
    await saveRecipe(t.data, { name: 'P', servings: 1, items: [{ food_id: t.oats, quantity: 60 }] }, id);
    expect(await t.store.rows('recipe_items')).toEqual([
      { ...before.find((i) => i.food_id === t.oats)!, quantity: 60 },
    ]);
  });

  it('saves products from Open Food Facts with it, one food for each barcode', async () => {
    const t = await kitchen();
    const bar = food('Bar', { barcode: '0036000291452', kcal_per_serving: 400 });
    const other = { ...bar, barcode: '036000291452' }; // the same one
    const before = t.writes.length;
    const id = await saveRecipe(t.data, {
      name: 'Bars',
      servings: 1,
      items: [
        { food_id: 'off/a', quantity: 50, save: bar },
        { food_id: t.oats, quantity: 100 },
        { food_id: 'off/b', quantity: 25, save: other },
      ],
    });
    expect(t.writes).toHaveLength(before + 1);
    const made = myFoods(t.data).filter((f) => f.name === 'Bar');
    expect(made).toMatchObject([{ source: 'off', kcal_per_serving: 400 }]);
    expect(recipeById(t.data, id)).toMatchObject({
      total_kcal: 200 + 200 + 100,
      total_weight_g: 175,
      items: [
        { food_id: made[0]!.id, quantity: 50 },
        { food_id: t.oats },
        { food_id: made[0]!.id, quantity: 25 },
      ],
    });

    // The account's own numbers count, not the product's.
    await saveFood(t.data, { ...bar, kcal_per_serving: 300 }, made[0]!.id);
    const again = await saveRecipe(t.data, {
      name: 'Again',
      servings: 1,
      items: [{ food_id: 'off/a', quantity: 100, save: other }],
    });
    expect(recipeById(t.data, again)).toMatchObject({ total_kcal: 300, items: [{ food_id: made[0]!.id }] });
    expect(myFoods(t.data).filter((f) => f.name === 'Bar')).toHaveLength(1);
  });

  it('saves no product when the recipe can’t be', async () => {
    const t = await kitchen();
    const items = [
      { food_id: 'off/a', quantity: 50, save: food('Bar', { barcode: '4006381333931' }) },
      { food_id: 'elsewhere', quantity: 1 },
    ];
    await expect(saveRecipe(t.data, { name: 'P', servings: 1, items })).rejects.toThrow(
      'isn’t on this phone',
    );
    expect(names(myFoods(t.data))).not.toContain('Bar');
  });

  it('refuses one without a name, servings or ingredients', async () => {
    const t = await kitchen();
    const items = [{ food_id: t.oats, quantity: 1 }];
    await expect(saveRecipe(t.data, { name: ' ', servings: 1, items })).rejects.toThrow('name');
    await expect(saveRecipe(t.data, { name: 'P', servings: 0, items })).rejects.toThrow('Servings');
    await expect(saveRecipe(t.data, { name: 'P', servings: 1, items: [] })).rejects.toThrow('ingredient');
    await expect(
      saveRecipe(t.data, { name: 'P', servings: 1, items: [{ food_id: t.oats, quantity: 0 }] }),
    ).rejects.toThrow('more than 0');
    expect(await t.store.rows('recipes')).toEqual([]);
  });

  it('a deleted one leaves the list and keeps its name', async () => {
    const t = await kitchen();
    const items = [{ food_id: t.oats, quantity: 1 }];
    const id = await saveRecipe(t.data, { name: 'P', servings: 1, items });
    expect(names(listRecipes(t.data))).toEqual(['P']);
    await archiveRecipe(t.data, id);
    expect(listRecipes(t.data)).toEqual([]);
    expect(recipeById(t.data, id)?.name).toBe('P');
  });
});

it('Diary Hours stay on the phone', async () => {
  const t = await testData();
  await setDiaryHours(t.data, { from: 5, to: 24 });
  expect(readPref(t.db, 'diary_hours')).toEqual({ from: 5, to: 24 });
  await expect(setDiaryHours(t.data, { from: 9, to: 9 })).rejects.toThrow('after the first');
  expect(t.writes).toEqual([]);
});

it('Units change only their columns of the profile, and need one', async () => {
  const t = await testData();
  await expect(setUnits(t.data, { energy: 'kj' })).rejects.toThrow('no profile');
  const row = sampleRow('user_profile', { unit_mass: 'lb' });
  await t.store.write([{ table: 'user_profile', op: 'upsert', row }]);
  await setUnits(t.data, { energy: 'kj' });
  expect(await t.store.rows('user_profile')).toEqual([{ ...row, unit_energy: 'kj' }]);
  await setUnits(t.data, { mass: 'kg' });
  expect(await t.store.rows('user_profile')).toEqual([{ ...row, unit_energy: 'kj', unit_mass: 'kg' }]);
});

it('knows which picked things were deleted since, and never takes a reference food for one', async () => {
  const t = await testData();
  const gram = { label: 'g', base_amount: 1, named: false };
  const own = async (name: string) => {
    const id = await saveFood(t.data, food(name));
    return { id, item: pickFood(foodById(t.data, id)!, gram, 50) };
  };
  const [kept, hidden, gone] = [await own('Kept'), await own('Hidden'), await own('Gone')];
  reference(t, 'ref', 'Banana');
  const banana = pickFood(foodById(t.data, 'ref')!, gram, 50);
  const recipe = await saveRecipe(t.data, {
    name: 'Bowl',
    servings: 1,
    items: [{ food_id: kept.id, quantity: 50 }],
  });
  const bowl = pickRecipe(recipeById(t.data, recipe)!, 1);
  const rest = [
    pickNewFood(food('Online'), gram, 50),
    pickQuick({ kcal: 1, protein_g: 0, carb_g: 0, fat_g: 0 }),
  ];
  const all = [kept.item, hidden.item, gone.item, banana, bowl, ...rest];
  expect([...deletedPicks(t.data, all)]).toEqual([]);

  await archiveFood(t.data, hidden.id);
  await archiveRecipe(t.data, recipe);
  await t.data.write([{ table: 'foods', op: 'delete', id: gone.id }]);
  // While the USDA foods are copied in again after an update, they're all missing for a moment.
  t.db.delete(reference_foods).run();
  t.data.changed(['reference_foods']);
  expect([...deletedPicks(t.data, all)]).toEqual([hidden.item, gone.item, bowl]);
});
