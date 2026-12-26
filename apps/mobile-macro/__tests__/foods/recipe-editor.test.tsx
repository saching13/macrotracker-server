import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';
import type { MacroData } from '../../src/data/macro-data';
import type * as Provider from '../../src/data/provider';
import { food_servings, foods, log_entries, recipe_items, recipes } from '../../src/db/schema';
import { routes } from '../../src/navigation/routes';
import { openDb, startSignedIn } from '../../test/app';
import { doubleTap, sheetCount } from '../../test/kit';
import { answer as online, hit } from '../../test/log-kit';
import { sampleRow } from '../../test/rows';

/* New Recipe and Edit Recipe with their two ingredient sheets, in the whole app. */

jest.mock(
  'expo-secure-store',
  () => jest.requireActual<{ secureStore: object }>('../../test/app').secureStore,
);
jest.mock('../../src/db/client', () => ({
  openMacroDb: () => jest.requireActual<{ openDb: () => unknown }>('../../test/app').openDb(),
}));
jest.mock('../../src/db/bundled-foods', () => ({
  bundledFoods: jest.requireActual<{ bundledFoods: object }>('../../test/app').bundledFoods,
}));
jest.mock('@macrotracker/native-ui', () => jest.requireActual<{ kit: object }>('../../test/kit').kit);

let data: MacroData | null;
jest.mock('../../src/navigation/settings-button', () => ({
  SettingsButton: function Probe() {
    data = jest.requireActual<typeof Provider>('../../src/data/provider').useMacroData();
    return null;
  },
}));

type Button = { text?: string; onPress?: () => void };
let alert: jest.SpyInstance;
beforeEach(async () => {
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  startSignedIn(true);
  const db = await openDb();
  for (const t of [foods, food_servings, log_entries, recipe_items, recipes]) db.delete(t).run();
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(100)));
const open = async (url: string) => {
  await renderRouter('./app', { initialUrl: url });
  await settle();
};
const press = async (label: string | RegExp) => {
  await fireEvent.press(screen.getByLabelText(label));
  await settle();
};
const type = (label: string | RegExp, text: string) =>
  fireEvent.changeText(screen.getByLabelText(label), text);
const answer = async (text: string) => {
  const buttons = alert.mock.lastCall![2] as Button[];
  await act(async () => buttons.find((b) => b.text === text)!.onPress!());
  await settle();
};
const saveIsOff = () => screen.getByLabelText('Save').props.accessibilityState.disabled as boolean;
const insert = async (table: 'foods' | 'recipes' | 'recipe_items' | 'food_servings', over: object) => {
  const tables = { foods, recipes, recipe_items, food_servings };
  (await openDb())
    .insert(tables[table])
    .values(sampleRow(table, over as Record<string, unknown>) as never)
    .run();
};
const storedRecipes = async () => (await openDb()).select().from(recipes).all();
const storedItems = async () => (await openDb()).select().from(recipe_items).all();

/** Oats: 380 kcal, 13 / 60 / 7, iron 4.2 in 100 g. Milk: 60 kcal in 100 ml, and its iron isn't known. */
beforeEach(async () => {
  await insert('foods', { id: 'f1' });
  await insert('foods', {
    id: 'f2',
    name: 'Milk',
    brand: null,
    barcode: null,
    serving_unit: 'ml',
    kcal_per_serving: 60,
    protein_g: 3,
    carb_g: 5,
    fat_g: 3,
    fiber_g: null,
    nutrients: '{"calcium":120}',
  });
  await insert('food_servings', { id: 's1', food_id: 'f1', label: 'cup', base_amount: 80 });
});

const addIngredient = async (food: RegExp, amount?: string, serving?: string) => {
  await press('Add Ingredient');
  await press(food);
  if (serving) await press(serving);
  if (amount) await type('Amount', amount);
  await press('Add');
};

it('makes a recipe, the same food in it twice', async () => {
  await open('/diary');
  await act(async () => router.push(routes.newRecipe()));
  expect(screen.getByText('Can’t save yet. Enter a name.')).toBeTruthy();
  await type('Name', 'Porridge');
  expect(screen.getByText('Can’t save yet. Add an ingredient.')).toBeTruthy();
  await type('Servings', '2');
  await addIngredient(/^Oats/); // a cup, its first serving
  expect(screen).toHavePathname('/recipes/new/edit');
  expect(screen.getByLabelText('Oats: 1 cup, Mill')).toBeTruthy();
  await addIngredient(/^Milk/, '1/2', 'cup');
  await addIngredient(/^Oats/, '20', 'g');
  // 100 g of oats and half a cup (118.3 ml) of milk, for two.
  expect(screen.getByLabelText('Calories: 225 kcal')).toBeTruthy();
  expect(screen.getByLabelText('Iron: 2.1 mg')).toBeTruthy();
  expect(screen.getByLabelText('Calcium: 71 mg')).toBeTruthy();
  expect(screen.getByLabelText('Fiber: 5 g')).toBeTruthy();
  expect(screen.queryByLabelText(/^Zinc/)).toBeNull(); // nobody lists it: left out, not 0
  expect(screen.getByText(/there may be more/)).toBeTruthy();
  await press('Save');
  expect(screen).toHavePathname('/diary');
  const [recipe, ...others] = await storedRecipes();
  expect(others).toEqual([]);
  expect(recipe).toMatchObject({ name: 'Porridge', servings: 2, total_weight_g: 100, archived: 0 });
  expect(recipe!.total_kcal).toBeCloseTo(380 + 60 * 1.182941, 3);
  const items = await storedItems();
  expect(items.map((i) => [i.recipe_id, i.food_id])).toEqual([
    [recipe!.id, 'f1'],
    [recipe!.id, 'f2'],
    [recipe!.id, 'f1'],
  ]);
  expect(items.map((i) => Math.round(i.quantity * 10) / 10)).toEqual([80, 118.3, 20]);
});

it('finds USDA foods', async () => {
  await open('/recipes/new/edit');
  await press('Add Ingredient');
  await type('Search Foods', 'banana');
  await settle();
  await press(/^Bananas, raw/);
  await press('Add');
  expect(screen.getByLabelText('Bananas, raw: 100 g')).toBeTruthy();
});

describe('from Open Food Facts', () => {
  const OFF = 'search.openfoodfacts.org';
  const products = (...hits: object[]) => ({ [OFF]: () => Promise.resolve({ body: { hits } }) });
  const search = async (text: string) => {
    await press('Add Ingredient');
    await type('Search Foods', text);
    await act(async () => void (await jest.advanceTimersByTimeAsync(1000)));
  };

  it('puts a product in, saved with the recipe and only then', async () => {
    online({
      ...products(hit('5000159484695', 'Skyr')),
      '/api/v3/product/': () =>
        Promise.resolve({
          body: { product: hit('5000159484695', 'Skyr', { calcium_100g: 0.15 }) },
        }),
    });
    await open('/recipes/new/edit');
    await type('Name', 'Bowl');
    await search('skyr');
    expect(screen.getByText(/^From Open Food Facts/)).toBeTruthy();
    await press(/^Skyr/);
    expect(screen).toHavePathname('/recipes/ingredient-amount');
    expect(screen.getByText(/^From Open Food Facts/)).toBeTruthy();
    await type('Amount', '200');
    await press('Add');
    expect(screen).toHavePathname('/recipes/new/edit');
    expect(screen.getByLabelText('Calories: 120 kcal')).toBeTruthy();
    expect(screen.getByLabelText('Calcium: 300 mg')).toBeTruthy();
    expect(await (await openDb()).select().from(foods).all()).toHaveLength(2); // oats and milk

    // Changed before it's saved, and a second time in the recipe.
    await press('Skyr: 200 g');
    await type('Amount', '100');
    await press('Done');
    await search('skyr');
    await press(/^Skyr/);
    await press('Add');
    expect(screen.getAllByLabelText('Skyr: 100 g')).toHaveLength(2);
    await press('Save');
    const saved = (await (await openDb()).select().from(foods).all()).filter((f) => f.name === 'Skyr');
    expect(saved).toMatchObject([{ barcode: '5000159484695', source: 'off', nutrients: '{"calcium":150}' }]);
    expect(await storedRecipes()).toMatchObject([{ total_kcal: 120, total_weight_g: 200 }]);
    expect((await storedItems()).map((i) => i.food_id)).toEqual([saved[0]!.id, saved[0]!.id]);
  });

  it('leaves out one that’s a food already', async () => {
    await insert('foods', { id: 'f4', name: 'My Skyr', barcode: '5000159484695' });
    online(products(hit('5000159484695', 'Skyr'), hit('3017620422003', 'Skyr Vanilla')));
    await open('/recipes/new/edit');
    await search('skyr');
    expect(screen.getByLabelText(/^My Skyr/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Skyr:/)).toBeNull();
    expect(screen.getByLabelText(/^Skyr Vanilla/)).toBeTruthy();
  });

  it('says when it can’t be reached, and tries again', async () => {
    online({ [OFF]: () => Promise.resolve({ status: 429 }) });
    await open('/recipes/new/edit');
    await search('skyr');
    expect(screen.getByText(/too many searches/)).toBeTruthy();
    online(products(hit('5000159484695', 'Skyr')));
    await press('Try Again');
    expect(screen.getByLabelText(/^Skyr/)).toBeTruthy();
  });
});

it('says why an amount can’t be used', async () => {
  await open('/recipes/new/edit');
  await press('Add Ingredient');
  await press(/^Milk/);
  await type('Amount', '0');
  expect(screen.getByText('The amount must be more than 0.')).toBeTruthy();
  expect(screen.getByLabelText('Add').props.accessibilityState.disabled).toBe(true);
  // Back to the list, which still waits for its answer.
  await act(async () => router.back());
  expect(screen).toHavePathname('/recipes/ingredient');
  await press(/^Milk/);
  await press('Add');
  expect(screen).toHavePathname('/recipes/new/edit');
  expect(screen.getByLabelText('Milk: 100 ml')).toBeTruthy();
});

it('starts the amount over when the serving changes', async () => {
  await open('/recipes/new/edit');
  await press('Add Ingredient');
  await press(/^Milk/); // 100 ml
  await press('cup');
  expect(screen.getByLabelText('Amount').props.value).toBe('1'); // not 100 cups
  await type('Amount', '2');
  await press('cup');
  expect(screen.getByLabelText('Amount').props.value).toBe('2');
  await press('ml');
  expect(screen.getByLabelText('Amount').props.value).toBe('100');
});

it('says a corrected search as Log Food does', async () => {
  await insert('foods', { id: 'f3', name: 'Greek Yogurt' });
  await open('/recipes/new/edit');
  await press('Add Ingredient');
  await type('Search Foods', 'yogrut');
  await settle();
  expect(screen.getByText('No foods match “yogrut”. Showing “yogurt”.')).toBeTruthy();
});

it('the ingredient’s amount is inside the Add Ingredient sheet', async () => {
  await open('/recipes/new/edit');
  const before = sheetCount();
  await press('Add Ingredient');
  expect(sheetCount()).toBe(before + 1);
  await press(/^Milk/);
  expect(sheetCount()).toBe(before + 1);
});

it('uses a food made on the way', async () => {
  await open('/recipes/new/edit');
  await press('Add Ingredient');
  await type('Search Foods', 'Secret Spice');
  await settle();
  expect(screen.getByText('No foods match.')).toBeTruthy();
  await press('New Food');
  expect(screen.getByLabelText('Name').props.value).toBe('Secret Spice');
  for (const f of ['Calories (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)']) await type(f, '0');
  await press('Save');
  expect(screen).toHavePathname('/recipes/ingredient-amount');
  await press('Add');
  expect(screen).toHavePathname('/recipes/new/edit');
  expect(screen.getByLabelText('Secret Spice: 100 g')).toBeTruthy();
});

it('a link to an ingredient sheet, with no recipe waiting, closes', async () => {
  await open('/recipes/ingredient');
  expect(screen).toHavePathname('/');
});

it('a double tap on Save makes one recipe', async () => {
  await open('/recipes/new/edit');
  await type('Name', 'Once');
  await addIngredient(/^Milk/);
  await act(async () => doubleTap(screen.getByLabelText('Save')));
  await settle();
  expect(await storedRecipes()).toHaveLength(1);
});

it('asks before throwing changes away', async () => {
  await open('/diary');
  await act(async () => router.push(routes.newRecipe()));
  await addIngredient(/^Milk/);
  await press('Cancel');
  expect(alert.mock.lastCall![0]).toBe('Discard Changes?');
  await answer('Discard Changes');
  expect(screen).toHavePathname('/diary');
  expect(await storedRecipes()).toEqual([]);
});

describe('a stored recipe', () => {
  beforeEach(async () => {
    // Its totals are from when it was made: the foods have changed since.
    await insert('recipes', { id: 'r1' });
    await insert('recipe_items', { id: 'i1', quantity: 200.123456 });
    await insert('recipe_items', { id: 'i2', food_id: 'f2', quantity: 300 });
  });

  it('renamed, keeps its totals and ingredients exactly', async () => {
    const [before] = await storedRecipes();
    const items = await storedItems();
    await open('/recipes/r1/edit');
    expect(screen.getByLabelText('Calories: 380 kcal')).toBeTruthy(); // 760 for two, as stored
    await type('Name', 'Better Porridge');
    await press('Save');
    expect(await storedRecipes()).toEqual([{ ...before, name: 'Better Porridge' }]);
    expect(await storedItems()).toEqual(items);
  });

  it('keeps what synced while it was open, but for what was changed here', async () => {
    const [r1] = await storedRecipes();
    await open('/recipes/r1/edit');
    await press('Milk: 300 ml');
    await type('Amount', '100');
    await press('Done');
    await act(async () =>
      data!.write([
        { table: 'recipes', op: 'upsert', row: { ...r1!, name: 'Theirs', servings: 4 } },
        {
          table: 'recipe_items',
          op: 'upsert',
          row: { id: 'i1', recipe_id: 'r1', food_id: 'f1', quantity: 50 },
        },
        {
          table: 'recipe_items',
          op: 'upsert',
          row: { id: 'i9', recipe_id: 'r1', food_id: 'u1', quantity: 100 },
        },
      ]),
    );
    await settle();
    await press('Save');
    // 190 of oats, 60 of milk and 89 of banana.
    expect(await storedRecipes()).toMatchObject([{ name: 'Theirs', servings: 4, total_kcal: 339 }]);
    expect((await storedItems()).map((i) => [i.id, i.quantity]).sort()).toEqual([
      ['i1', 50],
      ['i2', 100],
      ['i9', 100],
    ]);
  });

  it('renamed, keeps the servings and ingredients that synced', async () => {
    const [r1] = await storedRecipes();
    await open('/recipes/r1/edit');
    await type('Name', 'Mine');
    const theirs = { ...r1!, servings: 4, total_kcal: 100 };
    await act(async () =>
      data!.write([
        { table: 'recipes', op: 'upsert', row: theirs },
        { table: 'recipe_items', op: 'delete', id: 'i2' },
      ]),
    );
    await settle();
    await press('Save');
    expect(await storedRecipes()).toEqual([{ ...theirs, name: 'Mine' }]);
    expect(await storedItems()).toHaveLength(1);
  });

  it('opening an ingredient and pressing Done changes nothing', async () => {
    await open('/recipes/r1/edit');
    await press('Oats: 200.1 g, Mill');
    await press('Done');
    await press('Cancel');
    expect(alert).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/');
  });

  it('with another amount is added up again, and the other rows stay', async () => {
    await open('/recipes/r1/edit');
    await press('Oats: 200.1 g, Mill');
    await type('Amount', '100');
    await press('Done');
    expect(screen.getByLabelText('Calories: 280 kcal')).toBeTruthy(); // (380 + 180) for two
    await press('Save');
    expect(await storedRecipes()).toMatchObject([{ id: 'r1', total_kcal: 560, total_weight_g: 100 }]);
    expect(await storedItems()).toMatchObject([
      { id: 'i1', quantity: 100 },
      { id: 'i2', quantity: 300 },
    ]);
  });

  it('loses an ingredient from its sheet', async () => {
    await open('/recipes/r1/edit');
    await press('Milk: 300 ml');
    await press('Remove Ingredient');
    expect(screen.queryByLabelText(/^Milk/)).toBeNull();
    await press('Save');
    expect((await storedItems()).map((i) => i.id)).toEqual(['i1']);
  });

  it('with a food that isn’t here can be renamed, but not added up', async () => {
    await insert('recipe_items', { id: 'i3', food_id: 'elsewhere', quantity: 5 });
    await open('/recipes/r1/edit');
    await type('Name', 'Renamed');
    expect(saveIsOff()).toBe(false);
    await press('Milk: 300 ml');
    await press('Remove Ingredient');
    expect(screen.getByText(/isn’t on this phone, so the recipe can’t be added up/)).toBeTruthy();
    expect(saveIsOff()).toBe(true);
    await press(/^A Food That Isn’t on This Phone/);
    await answer('Remove Ingredient');
    expect(saveIsOff()).toBe(false);
  });

  it('is hidden when deleted, after asking', async () => {
    await open('/recipes/r1/edit');
    await press('Delete Recipe');
    await answer('Delete Recipe');
    expect(screen).toHavePathname('/');
    expect(await storedRecipes()).toMatchObject([{ id: 'r1', name: 'Porridge', archived: 1 }]);
    expect(await storedItems()).toHaveLength(2);
    await act(async () => router.push(routes.editRecipe('r1')));
    expect(screen.getByText('This recipe was deleted.')).toBeTruthy();
  });
});
