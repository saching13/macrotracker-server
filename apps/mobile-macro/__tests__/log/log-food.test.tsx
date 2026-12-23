import { SqliteStore } from '@macrotracker/mobile-core/sync';
import { act, fireEvent, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { AccessibilityInfo } from 'react-native';
import { localDate } from '../../src/time';
import {
  answer,
  answerAlerts,
  asked,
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

/* Log Food in the real app, over a database in memory. */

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

const OATS = { id: 'oats', name: 'Oats', brand: null, barcode: null };
const CUP = { id: 's1', food_id: 'oats', label: 'cup', base_amount: 80 };
const TARGET = { id: 't', effective_date: '2026-01-01', kcal: 2000, protein_g: 100, carb_g: 200, fat_g: 70 };
const SEARCH = 'Foods, Brands and Recipes';
const online = (hits: object[]) => ({
  'search.openfoodfacts.org': () => Promise.resolve({ body: { hits } }),
});

let alerts: string[];
beforeEach(async () => {
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  alerts = answerAlerts('Cancel');
  await seed({ foods: [OATS], food_servings: [CUP], targets: [TARGET] });
});
afterEach(() => jest.restoreAllMocks());

const openFoods = async (url = '/log-food') => {
  await openApp(url);
  await fireEvent.press(screen.getByRole('tab', { name: 'My Foods' }));
};

describe('picking and logging', () => {
  it('+ picks the usual amount, and Log Foods logs them all at one time, once', async () => {
    await openFoods('/log-food?date=2026-12-01&time=08:00');
    expect(screen.getByText('Logging to Tue, Dec 1')).toBeTruthy();
    expect(button('Oats, 1 cup (80 g), 304 kcal')).toBeTruthy();
    await press('Add Oats');
    await press('Add Oats');
    expect(button('2 foods picked, 608 kcal · 1,392 left after')).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Oats added');
    await doublePress('Log Foods');
    await wait(500);
    const rows = await entries();
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r).toMatchObject({ local_date: '2026-12-01', logged_time: '08:00', food_id: 'oats', kcal: 304 });
    }
    expect(screen).toHavePathname('/');
    expect(alerts).toEqual([]);
  });

  it('goes over the target in words', async () => {
    await seed({ foods: [OATS], food_servings: [CUP], targets: [{ ...TARGET, kcal: 200 }] });
    await openFoods();
    await press('Add Oats');
    expect(button('1 food picked, 304 kcal · 104 over after')).toBeTruthy();
  });

  it('when saving fails nothing is logged, the foods stay picked, and it can be tried again', async () => {
    await openFoods();
    await press('Add Oats');
    await press('Add Oats');
    const write = jest
      .spyOn(SqliteStore.prototype, 'write')
      .mockRejectedValue(new Error('The disk is full.'));
    await press('Log Foods');
    expect(screen.getByText('The disk is full.')).toBeTruthy();
    expect(button(/^2 foods picked/)).toBeTruthy();
    expect(await entries()).toEqual([]);
    write.mockRestore();
    await press('Log Foods');
    expect(await entries()).toHaveLength(2);
  });

  it('without a time it logs to the moment of logging, not of opening', async () => {
    await openFoods();
    await press('Add Oats');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 24, 0, 5)));
    await press('Log Foods');
    expect(await entries()).toMatchObject([{ local_date: '2026-12-24', logged_time: '00:05' }]);
  });

  it('the time can be changed, and goes along to the next screens', async () => {
    await openFoods();
    await press(/^Time, /);
    await fireEvent.press(screen.getByLabelText('wheels'));
    await press('Done');
    expect(button(/^Time, 6:45/)).toBeTruthy();
    await press('Oats, 1 cup (80 g), 304 kcal');
    expect(screen).toHavePathname('/amount');
    await press('Log Food');
    await wait(500);
    expect(await entries()).toMatchObject([{ logged_time: '18:45', local_date: localDate(new Date()) }]);
    expect(screen).toHavePathname('/');
  });

  it('a chosen time stays on the day it was chosen, past midnight', async () => {
    await openFoods();
    await act(async () => jest.setSystemTime(new Date(2026, 11, 22, 23, 58)));
    await press('Add Oats');
    await press(/^Time, /);
    await fireEvent.press(screen.getByLabelText('wheels'));
    await press('Done');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 2)));
    await press('Log Foods');
    expect(await entries()).toMatchObject([{ local_date: '2026-12-22', logged_time: '18:45' }]);
  });

  it('Use Current Time follows the clock again, day and all', async () => {
    await openFoods();
    await act(async () => jest.setSystemTime(new Date(2026, 11, 22, 23, 58)));
    await press('Add Oats');
    await press(/^Time, /);
    await fireEvent.press(screen.getByLabelText('wheels'));
    await press('Done');
    await press(/^Time, /);
    await press('Use Current Time');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 2)));
    await press('Log Foods');
    expect(await entries()).toMatchObject([{ local_date: '2026-12-23', logged_time: '00:02' }]);
  });

  it('rounds as the Diary does, so what’s left after is what the Diary will say', async () => {
    await seed({
      foods: [{ ...OATS, kcal_per_serving: 100.4, serving_qty: 100 }],
      targets: [{ ...TARGET, kcal: 200.4 }],
      log_entries: [
        {
          food_id: null,
          kcal: 100.4,
          local_date: localDate(new Date()),
          serving_label: null,
          serving_amount: null,
        },
      ],
    });
    await openFoods();
    await press('Add Oats');
    // 200.8 eaten shows as 201, against a target of 200.
    expect(button('1 food picked, 100 kcal · 1 over after')).toBeTruthy();
  });

  it('never says 0 over', async () => {
    await seed({ foods: [{ ...OATS, kcal_per_serving: 200.3 }], targets: [{ ...TARGET, kcal: 200 }] });
    await openFoods();
    await press('Add Oats');
    expect(button('1 food picked, 200 kcal · 0 left after')).toBeTruthy();
  });

  it('a new food made here is offered for logging', async () => {
    await openApp('/log-food?date=2026-12-01&time=09:00');
    await press('New Food');
    await type('Name', 'Pancake');
    for (const n of ['Calories (kcal)', 'Protein (g)', 'Carbs (g)', 'Fat (g)']) await type(n, '10');
    await press('Save');
    await wait(500);
    expect(screen).toHavePathname('/amount');
    await press('Log Food');
    await wait(500);
    expect(await entries()).toMatchObject([{ local_date: '2026-12-01', logged_time: '09:00', kcal: 10 }]);
  });

  it('+ on a recipe adds the amount it was last logged with', async () => {
    const r = { id: 'r1', name: 'Porridge', total_kcal: 760, servings: 2 };
    const e = { food_id: null, recipe_id: 'r1', serving_label: 'serving' };
    await seed({
      recipes: [r],
      log_entries: [
        { ...e, quantity: 1.5, serving_amount: 1.5, created_at: '2026-12-02T08:00:00.000Z' },
        { ...e, quantity: 3, serving_amount: 3, created_at: '2026-12-01T08:00:00.000Z' },
      ],
    });
    await openApp('/log-food');
    await fireEvent.press(screen.getByRole('tab', { name: 'Recipes' }));
    expect(button('Porridge, 1.5 serving, 570 kcal')).toBeTruthy();
    await press('Add Porridge');
    await press('Log Foods');
    await wait(500);
    expect((await entries()).filter((x) => x.kcal === 570)).toMatchObject([{ quantity: 1.5 }]);
  });

  it('a food’s usual amount is the last one it was logged with', async () => {
    await seed({
      foods: [OATS],
      food_servings: [CUP],
      log_entries: [{ food_id: 'oats', serving_label: 'g', serving_amount: 50, quantity: 50 }],
    });
    await openApp('/log-food');
    expect(button('Oats, 50 g, 190 kcal')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'My Foods' }));
    expect(button('Oats, 50 g, 190 kcal')).toBeTruthy();
  });

  it('a serving the food no longer has opens as the same amount in grams', async () => {
    await seed({
      foods: [OATS],
      log_entries: [{ food_id: 'oats', serving_label: 'bowl', serving_amount: 2, quantity: 120 }],
    });
    await openApp('/log-food');
    await press('Oats, 2 bowl (120 g), 456 kcal');
    expect(screen.getByTestId('amount').props.value).toBe('120');
    expect(screen.getByTestId('amount-summary')).toHaveTextContent('456 kcal');
  });

  it('a recipe adds a serving; Recipes leads to the shared library', async () => {
    await seed({ recipes: [{ name: 'Porridge', total_kcal: 760, servings: 2 }] });
    await openApp('/log-food');
    await fireEvent.press(screen.getByRole('tab', { name: 'Recipes' }));
    await press('Add Porridge');
    await press('Shared Library');
    expect(screen).toHavePathname('/library');
    await act(async () => router.back());
    await press('Log Foods');
    expect(await entries()).toMatchObject([{ kcal: 380, food_id: null, quantity: 1 }]);
  });
});

describe('what’s picked', () => {
  it('a food or recipe deleted after it was picked isn’t logged; the others are', async () => {
    await seed({
      foods: [OATS, { ...OATS, id: 'rice', name: 'Rice' }],
      recipes: [{ id: 'r', name: 'Porridge', total_kcal: 380, servings: 1 }],
    });
    const write = jest.spyOn(SqliteStore.prototype, 'write');
    await openFoods();
    await press('Add Oats');
    await press('Add Rice');
    await press(/^Oats, /);
    answerAlerts('Delete Food');
    await press('Edit Food');
    await press('Delete Food');
    await wait(500);
    await act(async () => router.dismissTo('/log-food'));
    expect(button(/^1 food picked/)).toBeTruthy();

    await fireEvent.press(screen.getByRole('tab', { name: 'Recipes' }));
    await press('Add Porridge');
    expect(button(/^2 foods picked/)).toBeTruthy();
    // Another device deletes the recipe, and sync brings that here.
    const store = write.mock.contexts[0] as SqliteStore<string>;
    await act(async () => store.write([{ table: 'recipes', op: 'delete', id: 'r' }]));
    await wait(50);
    expect(button(/^1 food picked/)).toBeTruthy();
    await press('Log Foods');
    await wait(500);
    expect(await entries()).toMatchObject([{ food_id: 'rice' }]);
  });

  it('is listed to change or remove, and the list closes when it’s empty', async () => {
    await openFoods();
    await press('Add Oats');
    await press(/1 food picked/);
    expect(screen).toHavePathname('/picked');
    await press('Oats, 1 cup, 304 kcal');
    await type(/^Amount/, '1/2');
    await press('Update');
    expect(screen).toHavePathname('/picked');
    expect(button('Oats, 0.5 cup, 152 kcal')).toBeTruthy();
    await press('Remove Oats');
    await wait(50);
    expect(screen).toHavePathname('/log-food');
    expect(screen.queryByTestId('basket')).toBeNull();
  });

  it('is asked about on every way out, and dropped only when told to', async () => {
    await openFoods();
    await press('Add Oats');
    await press('Cancel');
    await act(async () => router.back()); // a swipe, or Android's Back
    expect(alerts).toEqual(['Discard Picked Foods?', 'Discard Picked Foods?']);
    expect(screen).toHavePathname('/log-food');
    answerAlerts('Discard Foods');
    await press('Cancel');
    expect(screen).toHavePathname('/');
    expect(await entries()).toEqual([]);
    await act(async () => router.push('/log-food'));
    expect(screen.queryByTestId('basket')).toBeNull();
  });

  it('nothing picked closes at once', async () => {
    await openFoods();
    await press('Cancel');
    expect(alerts).toEqual([]);
    expect(screen).toHavePathname('/');
  });
});

describe('searching', () => {
  it('shows the phone’s foods at once, and Open Food Facts’ below when they come', async () => {
    let send: (v: { body: unknown }) => void = () => undefined;
    answer({ 'search.openfoodfacts.org': () => new Promise((resolve) => (send = resolve)) });
    await openApp('/log-food');
    await type(SEARCH, 'oats');
    expect(button('Oats, 1 cup (80 g), 304 kcal')).toBeTruthy();
    expect(screen.getByText('Searching…')).toBeTruthy();
    expect(asked).toEqual([]); // still typing, for all it knows
    await wait(700);
    await act(async () => send({ body: { hits: [hit('4006381333931', 'Oat Bar')] } }));
    expect(button('Oat Bar, 100 g, 60 kcal')).toBeTruthy();
    expect(screen.getByText(/Open Database License/)).toBeTruthy();
    await press('Add Oat Bar');
    await press('Log Foods');
    expect(await savedFoods()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Oat Bar', source: 'off', barcode: '4006381333931' }),
      ]),
    );
  });

  it('leaves out a product that’s an own food already, even one this search doesn’t find', async () => {
    await seed({
      foods: [
        { ...OATS, id: 'snack', name: 'My snack', barcode: '0036000291452', source: 'import' },
        { ...OATS, id: 'gone', name: 'Old one', barcode: '4006381333931', archived: 1 },
      ],
    });
    answer(online([hit('036000291452', 'Choco Bar'), hit('4006381333931', 'Choco Drink')]));
    await openApp('/log-food');
    await type(SEARCH, 'choco');
    await wait(800);
    expect(screen.getByText('Choco Drink')).toBeTruthy();
    expect(screen.queryByText('Choco Bar')).toBeNull();
  });

  it('a failed search is spoken, each time', async () => {
    await openApp('/log-food');
    await type(SEARCH, 'oats');
    await wait(800);
    await press('Try Again');
    await wait(800);
    const said = jest.mocked(AccessibilityInfo.announceForAccessibility).mock.calls.flat();
    expect(said.filter((s) => s.includes('You’re offline'))).toHaveLength(2);
  });

  it('the day it logs to stays in view: in results, Amount, Quick Add, Picked Foods and Scan Barcode', async () => {
    const day = 'Logging to Tue, Dec 1';
    await openFoods('/log-food?date=2026-12-01');
    await press('Add Oats');
    await type(SEARCH, 'oats');
    expect(screen.getAllByText(day)).toHaveLength(1);
    // Only the screen on top is drawn, so each of these is its own.
    await act(async () => router.push('/library'));
    expect(screen.queryAllByText(day)).toHaveLength(0);
    await act(async () => router.back());
    for (const [open, path] of [
      ['Oats, 1 cup (80 g), 304 kcal', '/amount'],
      [/1 food picked/, '/picked'],
      ['Scan Barcode', '/barcode'],
    ] as const) {
      await press(open);
      expect(screen).toHavePathname(path);
      expect(screen.getAllByText(day)).toHaveLength(1);
      await act(async () => router.back());
    }
    await act(async () => router.push('/quick-add?date=2026-12-01'));
    expect(screen.getAllByText(day)).toHaveLength(1);
  });

  it('today isn’t announced as a day', async () => {
    await openFoods(`/log-food?date=${localDate(new Date())}&time=08:00`);
    expect(screen.queryByText(/^Logging to/)).toBeNull();
  });

  it('an old answer never replaces a newer one', async () => {
    const send: ((v: { body: unknown }) => void)[] = [];
    answer({ 'search.openfoodfacts.org': () => new Promise((resolve) => send.push(resolve)) });
    await openApp('/log-food');
    await type(SEARCH, 'milk');
    await wait(700);
    await type(SEARCH, 'milky');
    await wait(700);
    await act(async () => send[1]!({ body: { hits: [hit('22222222', 'New One')] } }));
    await act(async () => send[0]!({ body: { hits: [hit('11111111', 'Old One')] } }));
    expect(screen.getByText('New One')).toBeTruthy();
    expect(screen.queryByText('Old One')).toBeNull();
  });

  it('says why there’s no answer, and Try Again asks again', async () => {
    await openApp('/log-food');
    await type(SEARCH, 'oats');
    await wait(800);
    expect(screen.getByText(/You’re offline/)).toBeTruthy();
    expect(button('Oats, 1 cup (80 g), 304 kcal')).toBeTruthy();
    answer({ 'search.openfoodfacts.org': () => Promise.resolve({ status: 429 }) });
    await press('Try Again');
    expect(screen.getByText(/too many searches/)).toBeTruthy();
    answer(online([hit('33333333', 'Found It')]));
    await press('Try Again');
    expect(screen.getByText('Found It')).toBeTruthy();
  });

  it('says what it searched for instead of a typo, and finds recipes', async () => {
    await seed({ foods: [{ ...OATS, name: 'Yogurt' }], recipes: [{ name: 'Yogurt Bowl' }] });
    answer(online([]));
    await openApp('/log-food');
    await type(SEARCH, 'yogrut');
    expect(screen.getByText('No foods match “yogrut”. Showing “yogurt”.')).toBeTruthy();
    expect(button(/^Yogurt Bowl, 1 serving/)).toBeTruthy();
    await wait(800);
    expect(screen.getByText('No other products found.')).toBeTruthy();
  });

  it('nothing found leads to New Food with the name filled in', async () => {
    await openApp('/log-food');
    await type(SEARCH, 'zzxqv');
    expect(screen.getByText('No foods match.')).toBeTruthy();
    await press('New Food “zzxqv”');
    expect(screen).toHavePathname('/foods/new/edit');
    expect(screen.getByDisplayValue('zzxqv')).toBeTruthy();
  });

  it('two letters ask nobody', async () => {
    await openApp('/log-food');
    await type(SEARCH, 'oa');
    await wait(5_000);
    expect(asked).toEqual([]);
    expect(screen.queryByText('Open Food Facts')).toBeNull();
  });
});
