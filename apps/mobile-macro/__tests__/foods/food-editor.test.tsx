import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert, Dimensions } from 'react-native';
import type * as Provider from '../../src/data/provider';
import type { MacroData } from '../../src/data/macro-data';
import { food_servings, foods, log_entries, recipe_items, recipes, user_profile } from '../../src/db/schema';
import type { useNewFood } from '../../src/foods/new-food';
import { routes } from '../../src/navigation/routes';
import { openDb, startSignedIn } from '../../test/app';
import { doubleTap } from '../../test/kit';
import { sampleRow } from '../../test/rows';

/* New Food and Edit Food in the whole app, over a database in memory. */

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

let ask: ReturnType<typeof useNewFood>;
let data: MacroData | null;
jest.mock('../../src/navigation/settings-button', () => ({
  SettingsButton: function Probe() {
    ask = jest.requireActual<{ useNewFood: typeof useNewFood }>('../../src/foods/new-food').useNewFood();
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
  for (const t of [foods, food_servings, log_entries, recipe_items, recipes, user_profile])
    db.delete(t).run();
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
const stored = async () => (await openDb()).select().from(foods).all();
const servings = async () => (await openDb()).select().from(food_servings).all();
const addFood = async (over: Record<string, unknown> = {}) =>
  void (await openDb())
    .insert(foods)
    .values(sampleRow('foods', { id: 'f1', ...over }) as never)
    .run();

const fillMacros = async () => {
  await type('Calories (kcal)', '380');
  await type('Protein (g)', '13');
  await type('Carbs (g)', '60');
  await type('Fat (g)', '7,5');
};

it('makes a food from what’s typed', async () => {
  await open('/diary');
  await act(async () => router.push(routes.newFood()));
  expect(saveIsOff()).toBe(true);
  expect(screen.getByText('Can’t save yet. Enter a name.')).toBeTruthy();
  await type('Name', 'Oat Bar');
  expect(screen.getByText('Can’t save yet. Enter the calories, or 0.')).toBeTruthy();
  await fillMacros();
  await type('Brand', 'Mill');
  await type('Sodium (mg)', '0');
  await press(/^Minerals and Vitamins/);
  await type('Iron (mg)', '4.2');
  await press('Add Serving');
  await type('Serving 1 Name', 'bar');
  await type('Serving 1 Amount, g', '42.5');
  expect(saveIsOff()).toBe(false);
  expect(screen.queryByTestId('save-why')).toBeNull();
  await press('Save');
  expect(screen).toHavePathname('/diary');
  expect(alert).not.toHaveBeenCalled();
  const [food, ...others] = await stored();
  expect(others).toEqual([]);
  expect(food).toMatchObject({
    name: 'Oat Bar',
    brand: 'Mill',
    barcode: null,
    serving_qty: 100,
    serving_unit: 'g',
    kcal_per_serving: 380,
    fat_g: 7.5,
    sodium_mg: 0,
    fiber_g: null,
    nutrients: '{"iron":4.2}',
    source: 'custom',
    archived: 0,
  });
  expect(await servings()).toMatchObject([{ food_id: food!.id, label: 'bar', base_amount: 42.5 }]);
});

it('takes a named serving together with its weight', async () => {
  await open('/foods/new/edit');
  await type('Name', 'Rye Bread');
  expect(screen.queryByLabelText('Serving Weight')).toBeNull();
  await press('Named Serving');
  await type('Serving Name', 'slice');
  expect(screen.getByText('Nutrition for 1 slice')).toBeTruthy();
  await type('Serving Weight', '30');
  expect(screen.getByText('Nutrition for 1 slice (30 g)')).toBeTruthy();
  await fillMacros();
  // The other servings are in grams now too.
  await press('Add Serving');
  await type('Serving 1 Name', 'loaf');
  await type('Serving 1 Amount, g', '900');
  await press('Save');
  expect(await stored()).toMatchObject([{ serving_qty: 30, serving_unit: 'g', kcal_per_serving: 380 }]);
  expect(await servings()).toMatchObject([
    { label: 'slice', base_amount: 30, sort_order: 0 },
    { label: 'loaf', base_amount: 900, sort_order: 1 },
  ]);
});

it('a double tap on Save makes one food', async () => {
  await open('/foods/new/edit');
  await type('Name', 'Once');
  await fillMacros();
  await act(async () => doubleTap(screen.getByLabelText('Save')));
  await settle();
  expect(await stored()).toHaveLength(1);
});

it('starts from a barcode and a name, and gives the new food to who asked', async () => {
  await open('/barcode');
  const got = jest.fn();
  await act(async () => ask({ barcode: '4006381333931', name: 'Found Thing' }, got));
  await settle();
  expect(screen.getByLabelText('Barcode').props.value).toBe('4006381333931');
  expect(screen.getByLabelText('Name').props.value).toBe('Found Thing');
  await fillMacros();
  expect(got).not.toHaveBeenCalled();
  await press('Save');
  expect(screen).toHavePathname('/barcode');
  const [food] = await stored();
  expect(food!.barcode).toBe('4006381333931');
  expect(got.mock.calls).toEqual([[food!.id]]);
});

it('starts from an incomplete label, rounded as it’s shown, and says what’s missing', async () => {
  await open('/diary');
  const found = {
    name: 'Oat Bar',
    serving_qty: 100,
    serving_unit: 'g',
    protein_g: 4.80000019,
    carb_g: 60,
    servings: [{ label: 'bar', base_amount: 40 }],
    nutrients: { calcium: 100 },
  };
  await act(async () => router.push(routes.newFood({ barcode: '4006381333931', found })));
  await settle();
  expect(screen.getByLabelText('Protein (g)').props.value).toBe('4.8');
  expect(screen.getByText('Can’t save yet. Enter the calories, or 0.')).toBeTruthy();
  await type('Calories (kcal)', '330');
  await type('Fat (g)', '8');
  await press('Save');
  const [food] = await stored();
  expect(food).toMatchObject({
    name: 'Oat Bar',
    barcode: '4006381333931',
    protein_g: 4.8,
    nutrients: '{"calcium":100}',
  });
  expect(await servings()).toMatchObject([{ label: 'bar', base_amount: 40 }]);
});

it('canceled, it gives nothing, and a later food isn’t given either', async () => {
  await open('/barcode');
  const got = jest.fn();
  await act(async () => ask({ barcode: '4006381333931' }, got));
  // Filled in for them, so there's nothing of theirs to lose.
  await press('Cancel');
  expect(alert).not.toHaveBeenCalled();
  expect(screen).toHavePathname('/barcode');
  await act(async () => router.push(routes.newFood({ name: 'Other' })));
  await fillMacros();
  await press('Save');
  expect(await stored()).toHaveLength(1);
  expect(got).not.toHaveBeenCalled();
});

it('asks before throwing changes away', async () => {
  await open('/diary');
  await act(async () => router.push(routes.newFood()));
  await type('Name', 'Half');
  await press('Cancel');
  expect(alert.mock.lastCall![0]).toBe('Discard Changes?');
  await answer('Cancel');
  expect(screen.getByLabelText('Name').props.value).toBe('Half');
  await press('Cancel');
  await answer('Discard Changes');
  expect(screen).toHavePathname('/diary');
  expect(await stored()).toEqual([]);
});

it('hints at calories that don’t fit the macros, and saves them anyway', async () => {
  await open('/foods/new/edit');
  await type('Name', 'Beer');
  await fillMacros();
  expect(screen.queryByTestId('calorie-hint')).toBeNull();
  await type('Calories (kcal)', '38');
  expect(screen.getByText(/usually come to about 360 kcal/)).toBeTruthy();
  await press('Save');
  expect((await stored())[0]!.kcal_per_serving).toBe(38);
});

it('says what’s wrong beside what was typed', async () => {
  await open('/foods/new/edit');
  await type('Name', 'Oats');
  await fillMacros();
  await type('Fiber (g)', 'lots');
  expect(screen.getByRole('alert')).toHaveTextContent('Fiber: Enter a number, like 1.5 or 1/2.');
  expect(saveIsOff()).toBe(true);
});

it('a serving with a name of its own', async () => {
  await open('/foods/new/edit');
  await type('Name', 'Bread');
  await fillMacros();
  await press('Named Serving');
  expect(screen.getByText('Can’t save yet. Enter a name for the serving.')).toBeTruthy();
  await type('Serving Name', 'slice');
  expect(screen.getByText('Nutrition for 1 slice')).toBeTruthy();
  await press('Save');
  expect(await stored()).toMatchObject([{ serving_qty: 1, serving_unit: 'slice', kcal_per_serving: 380 }]);
});

describe('an own food', () => {
  it('changes only what was changed, and a new serving size scales nothing', async () => {
    await addFood({ protein_g: 1 / 3, is_favorite: 1, source: 'off' });
    const [before] = await stored();
    (await openDb())
      .insert(food_servings)
      .values({ id: 's1', food_id: 'f1', label: 'cup', base_amount: 80, sort_order: 0 })
      .run();
    await open('/foods/f1/edit');
    expect(screen.getByLabelText(/^Minerals and Vitamins: 1 Entered/)).toBeTruthy();
    await type('Serving Amount', '50');
    await press('Save');
    expect(await stored()).toEqual([{ ...before, serving_qty: 50 }]);
    expect(await servings()).toMatchObject([{ id: 's1', label: 'cup', base_amount: 80 }]);
  });

  it('keeps its unit, and offers a new food for another', async () => {
    await addFood();
    await open('/foods/f1/edit');
    expect(screen.getByLabelText('Unit: g')).toBeTruthy();
    expect(screen.queryByLabelText('Named Serving')).toBeNull();
    expect(screen.getByText(/A saved food’s unit can’t change/)).toBeTruthy();
    await press('New Food in Another Unit');
    expect(screen).toHavePathname('/foods/new/edit');
    expect(screen.getByLabelText('Name').props.value).toBe('Oats');
    expect(screen.getByLabelText('Named Serving')).toBeTruthy();
  });

  it('keeps what synced while it was open, but for what was changed here', async () => {
    await addFood();
    const db = await openDb();
    const serving = { food_id: 'f1', sort_order: 0 };
    db.insert(food_servings)
      .values([
        { ...serving, id: 's1', label: 'cup', base_amount: 80 },
        { ...serving, id: 's2', label: 'box', base_amount: 500, sort_order: 1 },
      ])
      .run();
    const [before] = await stored();
    await open('/foods/f1/edit');
    await type('Name', 'Rolled Oats');
    await type('Serving 1 Name', 'mug');
    await press('Remove box');
    await act(async () =>
      data!.write([
        { table: 'foods', op: 'upsert', row: { ...before!, kcal_per_serving: 370, brand: 'Farm' } },
        {
          table: 'food_servings',
          op: 'upsert',
          row: { ...serving, id: 's1', label: 'cup', base_amount: 90 },
        },
        {
          table: 'food_servings',
          op: 'upsert',
          row: { ...serving, id: 's3', label: 'scoop', base_amount: 30, sort_order: 2 },
        },
      ]),
    );
    await settle();
    await press('Save');
    expect(await stored()).toEqual([
      { ...before, name: 'Rolled Oats', kcal_per_serving: 370, brand: 'Farm' },
    ]);
    expect((await servings()).map((s) => [s.label, s.base_amount]).sort()).toEqual([
      ['mug', 90],
      ['scoop', 30],
    ]);
  });

  it('says so when another food has the barcode', async () => {
    await addFood();
    await addFood({ id: 'f2', name: 'Rye', barcode: null });
    await open('/foods/f2/edit');
    await type('Barcode', '4006381333931');
    expect(screen.getByText('“Oats” has this barcode already.')).toBeTruthy();
    expect(saveIsOff()).toBe(false);
  });

  it('is hidden when deleted, after asking; its row and past entries stay', async () => {
    await addFood();
    (await openDb())
      .insert(log_entries)
      .values(sampleRow('log_entries', { id: 'e1' }) as never)
      .run();
    await open('/foods/f1/edit');
    await press('Delete Food');
    await answer('Cancel');
    expect((await stored())[0]!.archived).toBe(0);
    await press('Delete Food');
    await answer('Delete Food');
    expect(screen).toHavePathname('/');
    expect(await stored()).toMatchObject([{ id: 'f1', name: 'Oats', archived: 1 }]);
    expect((await openDb()).select().from(log_entries).all()).toMatchObject([{ food_id: 'f1', kcal: 304 }]);
  });

  it('deleted on another phone while it’s open, says so and can’t be saved', async () => {
    await addFood();
    await open('/foods/f1/edit');
    await type('Name', 'Mine');
    await act(async () => data!.write([{ table: 'foods', op: 'delete', id: 'f1' }]));
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('This food was deleted.');
    expect(screen.getByLabelText('Name').props.value).toBe('Mine');
    expect(saveIsOff()).toBe(true);
    expect(screen.queryByLabelText('Delete Food')).toBeNull();
  });

  it('is typed and shown in kJ when the account uses it', async () => {
    await addFood({ kcal_per_serving: 100 });
    (await openDb())
      .insert(user_profile)
      .values(sampleRow('user_profile', { unit_energy: 'kj' }) as never)
      .run();
    await open('/foods/f1/edit');
    expect(screen.getByLabelText('Calories (kJ)').props.value).toBe('418.4');
    await type('Calories (kJ)', '836.8');
    await press('Save');
    expect((await stored())[0]!.kcal_per_serving).toBeCloseTo(200, 6);
  });

  it('already deleted, or not here, there’s no form', async () => {
    await addFood({ archived: 1 });
    await open('/foods/f1/edit');
    expect(screen.getByText('This food was deleted.')).toBeTruthy();
    expect(screen.queryByLabelText('Save')).toBeNull();
    await act(async () => router.push(routes.editFood('nowhere')));
    expect(screen.getByText(/isn’t on this phone/)).toBeTruthy();
  });
});

describe('a reference food', () => {
  it('from USDA is copied into My Foods, not changed', async () => {
    await open('/foods/u1/edit');
    expect(screen.getByText(/USDA foods can’t be changed/)).toBeTruthy();
    expect(screen.queryByLabelText('Delete Food')).toBeNull();
    await type('Name', 'Bananas, mine');
    await press('Save');
    const all = await stored();
    expect(all).toMatchObject([
      { name: 'Bananas, mine', kcal_per_serving: 89, source: 'custom', serving_qty: 100 },
    ]);
    expect(all[0]!.id).not.toBe('u1');
  });
});

it.each(['/foods/new/edit', '/recipes/new/edit'])(
  '%s: at accessibility text sizes, why it can’t be saved is under the first fields, not pushing them down',
  async (url) => {
    const window = Dimensions.get('window');
    const order = () =>
      screen
        .getAllByText(/^(Name|Can’t save yet\..*)$/)
        .map((t) => (t.props.children === 'Name' ? 'field' : 'reason'));
    await open(url);
    expect(order()).toEqual(['reason', 'field']);
    await act(async () => Dimensions.set({ window: { ...window, fontScale: 3 } }));
    expect(order()).toEqual(['field', 'reason']);
    await act(async () => Dimensions.set({ window }));
  },
);
