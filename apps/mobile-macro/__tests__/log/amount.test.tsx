import type { SyncRow } from '@macrotracker/shared';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import { Dimensions } from 'react-native';
import { router } from 'expo-router';
import { foods, reference_foods } from '../../src/db/schema';
import { routes } from '../../src/navigation/routes';
import type * as SyncProvider from '../../src/sync/provider';
import { openDb } from '../../test/app';
import { sampleRow } from '../../test/rows';
import {
  answer,
  answerAlerts,
  button,
  doublePress,
  entries,
  hit,
  openApp,
  press,
  savedFoods,
  seed,
  type,
  wait,
} from '../../test/log-kit';

/* Amount and Quick Add in the real app: what's typed, shown and saved. */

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
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: jest.requireActual<{ DateTimePicker: unknown }>('../../test/log-kit').DateTimePicker,
}));

// The running app's own writer, so its live reads hear of a change, as they do of a pull's.
let mockWrite: ReturnType<typeof SyncProvider.useLocalWrite>;
jest.mock('../../src/sync/provider', () => {
  const real = jest.requireActual<typeof SyncProvider>('../../src/sync/provider');
  return { ...real, useLocalWrite: () => (mockWrite = real.useLocalWrite()) };
});
const kj = () => sampleRow('user_profile', { unit_energy: 'kj' }) as SyncRow<'user_profile'>;

const YOGURT = {
  id: 'yo',
  name: 'Greek Yogurt',
  brand: null,
  barcode: null,
  kcal_per_serving: 73,
  protein_g: 10,
  carb_g: 4,
  fat_g: 2,
  sodium_mg: 34,
  trans_fat_g: null,
  nutrients: '{"calcium":115}',
};
const TARGET = { id: 't', effective_date: '2026-01-01', kcal: 2000, protein_g: 100, carb_g: 200, fat_g: 80 };
const ENTRY = {
  id: 'e1',
  food_id: 'yo',
  local_date: '2026-12-01',
  logged_time: '08:30',
  quantity: 100 / 3,
  serving_label: 'g',
  serving_amount: 100 / 3,
  kcal: 111.111,
  protein_g: 7.77,
  carb_g: 3.33,
  fat_g: 1.11,
};
const go = async (href: Parameters<typeof router.push>[0]) => {
  await act(async () => router.push(href));
  await wait(50);
};
/** A change to the entry from another device, as a pull brings it. */
const synced = async (change: object) => {
  const [row] = await entries();
  await act(async () => {
    await mockWrite!([{ table: 'log_entries', op: 'upsert', row: { ...row!, ...change } }]);
  });
  await wait(50);
};
const amount = () => screen.getAllByTestId('amount').at(-1)!;
const key = (name: string) => fireEvent.press(screen.getByRole('keyboardkey', { name }));
const summary = () => screen.getAllByTestId('amount-summary').at(-1)!;

let alerts: string[];
beforeEach(async () => {
  alerts = answerAlerts('Cancel');
  await seed({
    foods: [YOGURT],
    food_servings: [{ food_id: 'yo', label: 'container', base_amount: 170 }],
    targets: [TARGET],
    log_entries: [ENTRY],
  });
});
afterEach(() => jest.restoreAllMocks());
const log = { date: '2026-12-01', time: '09:00' };

describe('a food to log', () => {
  const open = async () => {
    await openApp('/log-food?date=2026-12-01&time=09:00');
    await go(routes.amount({ food: 'yo' }, log));
  };

  it('shows the amount’s calories, its share of the day, and only what the source lists', async () => {
    await open();
    expect(summary()).toHaveTextContent('124 kcal · 170 g');
    await fireEvent.press(screen.getByRole('radio', { name: 'g' }));
    expect(amount().props.value).toBe('100');
    await type('Amount in grams', '200');
    expect(summary()).toHaveTextContent('146 kcal');
    expect(screen.getByLabelText('Protein, 20 g, 20% of the day’s target')).toBeTruthy();
    expect(screen.getByLabelText('Sodium, 68 mg, 3% of the daily value')).toBeTruthy();
    expect(screen.getByLabelText('Calcium, 230 mg, 18% of the daily value')).toBeTruthy();
    expect(screen.queryByText('Trans Fat')).toBeNull();
    expect(screen.queryByText('Vitamins')).toBeNull();
  });

  it('the keypad opens from the number, types fractions, and Done closes it', async () => {
    await open();
    expect(screen.queryByTestId('keypad')).toBeNull();
    await fireEvent(amount(), 'focus');
    await key('1');
    await key('One half');
    expect(amount().props.value).toBe('1½');
    expect(summary()).toHaveTextContent('186 kcal · 255 g');
    expect(button('Log Food')).toBeTruthy();
    expect(button('Add Another')).toBeTruthy();
    await press('Done');
    expect(screen.queryByTestId('keypad')).toBeNull();
    await press('Log Food');
    expect(await entries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ serving_label: 'container', serving_amount: 1.5, quantity: 255 }),
      ]),
    );
  });

  it('at the largest text the keypad leaves room for the number: the buttons shrink while it’s open', async () => {
    const before = Dimensions.get('window');
    Dimensions.set({ window: { width: 375, height: 667, scale: 2, fontScale: 3.1 } });
    try {
      await open();
      const bar = () => screen.getAllByTestId('bar-buttons').at(-1)!;
      const text = () => within(bar()).getByText('Log Food').props.maxFontSizeMultiplier as unknown;
      expect(bar()).toHaveStyle({ flexDirection: 'column-reverse' });
      expect(text()).toBeUndefined();
      await fireEvent(amount(), 'focus');
      expect(bar()).toHaveStyle({ flexDirection: 'row' });
      expect(text()).toBeLessThan(1.5);
      await press('Done');
      expect(bar()).toHaveStyle({ flexDirection: 'column-reverse' });
    } finally {
      Dimensions.set({ window: before });
    }
  });

  it.each([
    ['', 'Enter an amount.'],
    ['0', 'The amount must be more than 0.'],
    ['1/0', "A fraction can't have 0 at the bottom."],
    ['abc', 'Enter a number, like 1.5 or 1/2.'],
  ])('“%s” is refused with a reason, and nothing is logged', async (text, reason) => {
    await open();
    await type(/^Amount/, text);
    expect(screen.queryByText(reason)).toBeNull();
    await press('Log Food');
    expect(screen.getByText(reason)).toBeTruthy();
    await press('Add Another');
    expect(screen).toHavePathname('/amount');
    expect(await entries()).toHaveLength(1);
  });

  it('a double tap logs once, with what was picked before', async () => {
    await open();
    await press('Add Another');
    expect(screen).toHavePathname('/log-food');
    expect(button(/^1 food picked/)).toBeTruthy();
    await go(routes.amount({ food: 'yo' }, log));
    await doublePress('Log Food');
    await wait(500);
    expect(await entries()).toHaveLength(3);
    expect(screen).toHavePathname('/');
    expect(alerts).toEqual([]);
  });

  it('a double tap on Add Another picks it once', async () => {
    await open();
    await doublePress('Add Another');
    expect(button(/^1 food picked/)).toBeTruthy();
  });

  it('a USDA food can be copied; an INDB one, or an own one, not', async () => {
    const db = await openDb();
    const [own] = db.select().from(foods).all();
    db.insert(reference_foods)
      .values([
        { ...own!, id: 'ref-usda', name: 'Banana', source: 'usda' },
        { ...own!, id: 'ref-indb', name: 'Dosa', source: 'indb' },
      ] as never)
      .run();
    await open();
    expect(screen.queryByText('Copy to My Foods')).toBeNull();
    await go(routes.amount({ food: 'ref-indb' }, log));
    expect(summary()).toHaveTextContent('73 kcal');
    expect(screen.queryByText('Copy to My Foods')).toBeNull();
    await go(routes.amount({ food: 'ref-usda' }, log));
    await press('Copy to My Foods');
    expect(screen).toHavePathname('/foods/new/edit');
    expect(screen.getByDisplayValue('Banana')).toBeTruthy();
  });

  it('one deleted from its form can’t be logged', async () => {
    await open();
    answerAlerts('Delete Food');
    await press('Edit Food');
    await press('Delete Food');
    await wait(500);
    expect(screen).toHavePathname('/amount');
    expect(screen.getByText('This food was deleted.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log Food' })).toBeNull();
    await press('Close');
    expect(screen).toHavePathname('/log-food');
  });

  it('nor can a deleted recipe', async () => {
    await seed({ recipes: [{ id: 'r1', archived: 1 }] });
    await openApp('/log-food');
    await go(routes.amount({ recipe: 'r1' }, log));
    expect(screen.getByText('This recipe was deleted.')).toBeTruthy();
  });

  it('a double tap on Edit Food opens one form', async () => {
    await open();
    await doublePress('Edit Food');
    await act(async () => router.back());
    await wait(100);
    expect(screen).toHavePathname('/amount');
  });

  it('after Copy to My Foods it goes on with the copy, at the amount typed', async () => {
    const db = await openDb();
    const [own] = db.select().from(foods).all();
    db.insert(reference_foods)
      .values([{ ...own!, id: 'ref-copied', name: 'Banana', source: 'usda' }] as never)
      .run();
    await openApp('/log-food');
    await go(routes.amount({ food: 'ref-copied' }, log));
    await type(/^Amount/, '150');
    await press('Copy to My Foods');
    await press('Save');
    await wait(500);
    expect(screen).toHavePathname('/amount');
    expect(amount().props.value).toBe('150');
    expect(screen.queryByText('Copy to My Foods')).toBeNull();
    await press('Log Food');
    expect((await entries()).find((e) => e.id !== 'e1')).toMatchObject({ quantity: 150, kcal: 109.5 });
    const logged = (await entries()).find((e) => e.id !== 'e1')!;
    expect((await savedFoods()).find((f) => f.id === logged.food_id)).toMatchObject({
      name: 'Banana',
      source: 'custom',
      kcal_per_serving: 73,
      nutrients: '{"calcium":115}',
    });
  });

  it('an amount over 100,000 is refused', async () => {
    await open();
    await type(/^Amount/, '100001');
    await press('Log Food');
    expect(screen.getByText('That’s too much. Check the number.')).toBeTruthy();
    expect(await entries()).toHaveLength(1);
  });

  it('a picked food’s new amount is asked about, unless it’s saved', async () => {
    await open();
    await press('Add Another');
    const change = async () => {
      await press(/^1 food picked/);
      await press(/^Greek Yogurt, /);
      await type(/^Amount/, '3');
    };
    await change();
    await press('Back');
    expect(alerts).toEqual(['Discard Changes?']);
    expect(screen).toHavePathname('/amount');
    await press('Update');
    expect(alerts).toHaveLength(1);
    expect(screen).toHavePathname('/picked');
    expect(button('Greek Yogurt, 3 container, 372 kcal')).toBeTruthy();
  });

  it('the star is saved', async () => {
    await open();
    await press('Add to Favorites');
    expect((await savedFoods())[0]).toMatchObject({ is_favorite: 1 });
    expect(button('Remove From Favorites')).toBeTruthy();
  });
});

describe('a product from Open Food Facts', () => {
  const product = {
    name: 'Skyr',
    barcode: '4006381333931',
    serving_qty: 100,
    serving_unit: 'g',
    kcal_per_serving: 60,
    protein_g: 10,
    carb_g: 4,
    fat_g: 1,
    source: 'off' as const,
  };

  it('shows at once, then with its minerals, which are saved with it', async () => {
    let send: (v: { body: unknown }) => void = () => undefined;
    answer({ '/api/v3/product/4006381333931': () => new Promise((r) => (send = r)) });
    await openApp('/log-food');
    await go(routes.amount({ product }, log));
    expect(summary()).toHaveTextContent('60 kcal');
    expect(screen.getByText(/Open Database License/)).toBeTruthy();
    await type(/^Amount/, '50');
    await act(async () => send({ body: { product: hit('4006381333931', 'Skyr', { calcium_100g: 0.12 }) } }));
    expect(amount().props.value).toBe('50');
    expect(screen.getByLabelText(/^Calcium, 60 mg/)).toBeTruthy();
    await press('Log Food');
    expect((await savedFoods()).find((f) => f.name === 'Skyr')).toMatchObject({
      nutrients: '{"calcium":120}',
    });
  });

  it('is logged as it is when nothing answers', async () => {
    await openApp('/log-food');
    await go(routes.amount({ product }, log));
    await press('Log Food');
    expect((await savedFoods()).find((f) => f.name === 'Skyr')).toMatchObject({ nutrients: null });
  });
});

describe('an entry in the diary', () => {
  const open = async () => {
    await openApp('/diary');
    await go(routes.amount({ entry: 'e1' }));
  };
  const changeTime = async () => {
    await press(/^Time: 8:30/);
    await fireEvent.press(screen.getByLabelText('wheels'));
    await press('Done');
  };

  it('changing only its time changes nothing else', async () => {
    const [before] = await entries();
    await open();
    expect(amount().props.value).toBe('33.333');
    await changeTime();
    await press('Save');
    expect(screen).toHavePathname('/diary');
    expect(await entries()).toEqual([{ ...before, logged_time: '18:45', meal: 'dinner' }]);
  });

  it('changing its amount scales its own numbers, not the food’s', async () => {
    await open();
    expect(summary()).toHaveTextContent('111 kcal');
    await type(/^Amount/, '66,6');
    expect(summary()).toHaveTextContent('222 kcal');
    await press('Save');
    const [e] = await entries();
    expect(e!.serving_amount).toBe(66.6);
    expect(e!.kcal).toBeCloseTo((111.111 * 66.6) / (100 / 3), 6);
    expect(e!.logged_time).toBe('08:30');
  });

  it('keeps changes that sync in while it’s open: only what the person changed is saved', async () => {
    await open();
    await synced({ logged_time: '12:15', meal: 'lunch', serving_amount: 50, quantity: 50, kcal: 200 });
    expect(button(/^Time: 12:15/)).toBeTruthy();
    expect(amount().props.value).toBe('50');
    expect(summary()).toHaveTextContent('200 kcal');
    await type(/^Amount/, '100');
    await press('Save');
    expect(await entries()).toMatchObject([{ logged_time: '12:15', serving_amount: 100, kcal: 400 }]);

    await go(routes.amount({ entry: 'e1' }));
    await synced({ logged_time: '13:00', serving_amount: 25, quantity: 25, kcal: 100 });
    await press(/^Time: 1:00/);
    await fireEvent.press(screen.getByLabelText('wheels'));
    await press('Done');
    await press('Save');
    expect(await entries()).toMatchObject([{ logged_time: '18:45', serving_amount: 25, kcal: 100 }]);
  });

  it('untouched, a synced change neither asks nor is written over', async () => {
    await open();
    await synced({ logged_time: '12:15', serving_amount: 50, quantity: 50, kcal: 200 });
    await press('Save');
    expect(await entries()).toMatchObject([{ logged_time: '12:15', serving_amount: 50, kcal: 200 }]);
    await go(routes.amount({ entry: 'e1' }));
    await synced({ logged_time: '13:00' });
    await press('Cancel');
    expect(alerts).toEqual([]);
    expect(screen).toHavePathname('/diary');
  });

  it('a time that syncs in while the wheels are open isn’t undone by Done', async () => {
    await open();
    await press(/^Time: 8:30/);
    await synced({ logged_time: '12:15' });
    await press('Done');
    await type(/^Amount/, '100');
    await press('Save');
    expect(await entries()).toMatchObject([{ logged_time: '12:15', serving_amount: 100 }]);
  });

  it('what was typed stays when another amount syncs in', async () => {
    await open();
    await type(/^Amount/, '70');
    await synced({ serving_amount: 50, quantity: 50, kcal: 200 });
    expect(amount().props.value).toBe('70');
    await press('Save');
    const [e] = await entries();
    expect(e!.serving_amount).toBe(70);
    expect(e!.kcal).toBeCloseTo(280, 6);
  });

  it('of a deleted food can be changed, but its food can’t be edited', async () => {
    await seed({ foods: [{ ...YOGURT, archived: 1 }], log_entries: [ENTRY] });
    await open();
    expect(screen.queryByLabelText('Edit Food')).toBeNull();
    await type(/^Amount/, '100');
    await press('Save');
    expect(await entries()).toMatchObject([{ serving_amount: 100 }]);
  });

  it('with its food gone, only what’s stored is shown, and it can still be changed', async () => {
    await seed({ log_entries: [ENTRY] });
    await open();
    expect(screen.getByText(/only what was logged is shown/)).toBeTruthy();
    expect(screen.getByLabelText(/^Total Fat, 1.1 g/)).toBeTruthy();
    expect(screen.queryByText('Sodium')).toBeNull();
    await type(/^Amount/, '100');
    await press('Save');
    expect((await entries())[0]!.kcal).toBeCloseTo(333.333, 2);
  });

  it('unsaved changes are asked about; deleting is too', async () => {
    await open();
    await type(/^Amount/, '50');
    await press('Cancel');
    expect(alerts).toEqual(['Discard Changes?']);
    answerAlerts('Delete');
    await press('Delete From Diary');
    expect(await entries()).toEqual([]);
    expect(screen).toHavePathname('/diary');
  });

  it('one that’s gone says so', async () => {
    await openApp('/diary');
    await go(routes.amount({ entry: 'nope' }));
    expect(screen.getByText('This entry was deleted.')).toBeTruthy();
    await press('Close');
    expect(screen).toHavePathname('/diary');
    await go(routes.quickAdd({}, 'nope'));
    expect(screen.getByText('This entry was deleted.')).toBeTruthy();
    await press('Close');
    expect(screen).toHavePathname('/diary');
  });
});

describe('quick add', () => {
  const quick = async (href = routes.quickAdd(log)) => {
    await openApp('/log-food?date=2026-12-01&time=09:00');
    await go(href);
  };
  const added = async () => (await entries()).filter((e) => e.food_id === null);

  it('logs calories and macros by hand', async () => {
    await quick();
    await type('Calories (kcal)', '1,234');
    await type('Protein (g)', '12,5');
    await type('Fat (g)', '0');
    await press('Log Food');
    expect(await added()).toMatchObject([
      { kcal: 1234, protein_g: 12.5, carb_g: 0, fat_g: 0, logged_time: '09:00', local_date: '2026-12-01' },
    ]);
  });

  it('empty calories come from the macros, and it says so', async () => {
    await quick();
    await type('Protein (g)', '10');
    await type('Fat (g)', '1 1/2');
    expect(screen.getByText(/counted from the macros: 54 kcal/)).toBeTruthy();
    await press('Log Food');
    expect(await added()).toMatchObject([{ kcal: 53.5 }]);
  });

  it('refuses what it can’t read and an empty form, instead of saving 0', async () => {
    await quick();
    await press('Log Food');
    expect(screen.getByText('Enter calories or a macro.')).toBeTruthy();
    await type('Calories (kcal)', '200');
    await type('Carbs (g)', 'ten');
    await press('Log Food');
    expect(screen.getByText('Enter a number, like 1.5 or 1/2.')).toBeTruthy();
    expect(await added()).toEqual([]);
  });

  it('takes kilojoules when the account counts in them', async () => {
    await seed({ user_profile: [{ unit_energy: 'kj' }] });
    await quick();
    await type('Calories (kJ)', '418.4');
    await press('Log Food');
    expect((await added())[0]!.kcal).toBeCloseTo(100, 6);
  });

  it('refuses more than 100,000 of anything', async () => {
    await quick();
    await type('Calories (kcal)', '200000');
    await press('Log Food');
    expect(screen.getByText('That’s too much. Check the number.')).toBeTruthy();
    expect(await added()).toEqual([]);
  });

  it('keeps the unit it opened with when kilojoules sync in', async () => {
    await seed({ user_profile: [{ unit_energy: 'kcal' }] });
    await quick();
    await type('Calories (kcal)', '500');
    await act(async () => mockWrite!([{ table: 'user_profile', op: 'upsert', row: kj() }]));
    await wait(50);
    expect(screen.getByLabelText('Calories (kcal)')).toBeTruthy();
    await press('Log Food');
    expect(await added()).toMatchObject([{ kcal: 500 }]);
  });

  it('one in the diary keeps what syncs in, in the fields nobody typed in', async () => {
    const row = { ...ENTRY, food_id: null, serving_label: null, serving_amount: null, quantity: 1 };
    await seed({ log_entries: [row] });
    await openApp('/diary');
    await go(routes.quickAdd({}, 'e1'));
    await synced({ kcal: 240 });
    await press('Cancel');
    expect(alerts).toEqual([]);
    await go(routes.quickAdd({}, 'e1'));
    await type('Protein (g)', '20');
    await synced({ logged_time: '12:15', kcal: 250, protein_g: 9 });
    expect(button(/^Time: 12:15/)).toBeTruthy();
    expect(screen.getByLabelText('Calories (kcal)').props.value).toBe('250');
    await press('Save');
    expect(await entries()).toMatchObject([
      { logged_time: '12:15', kcal: 250, protein_g: 20, carb_g: 3.33, fat_g: 1.11 },
    ]);
  });

  it('is picked with Add Another, and can be changed there', async () => {
    await quick();
    await type('Calories (kcal)', '200');
    await doublePress('Add Another');
    expect(alerts).toEqual([]);
    await press(/^1 food picked, 200 kcal/);
    await press('Quick Add, 200 kcal');
    await type('Calories (kcal)', '150');
    await press('Update');
    await press('Done');
    await press('Log Foods');
    await wait(500);
    expect(await added()).toMatchObject([{ kcal: 150 }]);
  });

  it('one in the diary keeps its numbers when only the time changes', async () => {
    const row = { ...ENTRY, food_id: null, serving_label: null, serving_amount: null, quantity: 1 };
    await seed({ log_entries: [row] });
    const [before] = await entries();
    await openApp('/diary');
    await go(routes.quickAdd({}, 'e1'));
    await press(/^Time: 8:30/);
    await fireEvent.press(screen.getByLabelText('wheels'));
    await press('Done');
    await press('Save');
    expect(await entries()).toEqual([{ ...before, logged_time: '18:45', meal: 'dinner' }]);
    await go(routes.quickAdd({}, 'e1'));
    await type('Calories (kcal)', '300');
    await press('Save');
    expect(await entries()).toMatchObject([{ kcal: 300, protein_g: 7.77 }]);
  });
});
