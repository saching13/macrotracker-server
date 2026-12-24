import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Dimensions } from 'react-native';
import { skipSetup } from '../../src/data/plan-actions';
import { macroDomain } from '../../src/sync/domain';
import { ACCOUNT, openDb, startSignedIn } from '../../test/app';
import { doubleTap } from '../../test/kit';
import { dataOver, type PlanSeed, seedPlan } from '../../test/plan-rows';
import { sampleRow } from '../../test/rows';

/*
 * The Dashboard in the whole app, over a database in memory, with no server.
 * It's Thursday, December 24, 2026, 4:20 PM where the phone is.
 */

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
// Every tab is drawn from the start: these would show some of the same rows.
jest.mock('../../src/body/body-screen', () => ({ BodyScreen: () => null }));
jest.mock('../../src/strategy/strategy-screen', () => ({ StrategyScreen: () => null }));

const TODAY = '2026-12-24';
let store: SqliteStore<SyncTable>;
let db: SyncDb;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 24, 16, 20) });
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  startSignedIn(true);
  db = (await openDb()) as SyncDb;
  store = new SqliteStore(db, macroDomain, { uuid: () => crypto.randomUUID() });
  await store.reset();
});
afterEach(() => jest.restoreAllMocks());

const seed = (s: PlanSeed = {}) => seedPlan(dataOver(db, store, { accountId: ACCOUNT }), s);
/** The same targets every day, from `from` on. */
const targets = (from: string) =>
  store.write(
    [
      {
        table: 'targets',
        op: 'upsert',
        row: sampleRow('targets', {
          effective_date: from,
          generated_at: `${from}T20:00:00.000Z`,
          weekday: null,
          kcal: 2050,
          protein_g: 144,
          carb_g: 240,
          fat_g: 57,
        }),
      },
    ],
    { accountId: ACCOUNT },
  );
/** 1,840 kcal on Tuesday, 2,000 on Wednesday, 900 so far today. */
const INTAKES = { '2026-12-22': 1840, '2026-12-23': 2000, [TODAY]: 900 };

const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async () => {
  await renderRouter('./app', { initialUrl: '/' });
  await wait(100);
};
const press = async (label: string | RegExp) => {
  await fireEvent.press(screen.getByLabelText(label));
  await wait(50);
};
const choose = async (title: string) => {
  await fireEvent.press(screen.getByRole('menuitem', { name: title }));
  await wait(50);
};
/** The screens and sheets over each other, from the bottom. */
const stacked = () => {
  interface State {
    routes: { name: string; state?: State }[];
  }
  // `renderRouter` adds it to `screen`, but the types don't say so.
  const root = (screen as unknown as { getRouterState: () => State }).getRouterState().routes[0]!;
  return root.state?.routes.map((r) => r.name);
};
const readout = () => screen.getByTestId('bar-selected').props.accessibilityLabel as string;
const layOut = async () => {
  for (const chart of screen.getAllByTestId('dashboard-chart')) {
    await fireEvent(chart.children[0] as never, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 140 } },
    });
  }
};

describe('the check-in row', () => {
  const row = 'Weekly Check-In, Your new targets are ready to review';

  it('is there when a check-in is due, and a double tap opens one sheet', async () => {
    await seed();
    await open();
    await act(async () => doubleTap(screen.getByLabelText(row)));
    await wait(50);
    expect(screen).toHavePathname('/check-in');
    expect(stacked()).toEqual(['(tabs)', 'check-in']);
  });

  it.each([
    ['one could be done early', '2026-12-26', '2026-12-21'],
    ['the last one is new', TODAY, TODAY],
  ])('isn’t when %s', async (_, today, from) => {
    jest.setSystemTime(new Date(`${today}T16:20:00`));
    await seed({ targets: from });
    await open();
    expect(screen.getByText('This Week')).toBeTruthy();
    expect(screen.queryByText('Weekly Check-In')).toBeNull();
  });
});

describe('This Week', () => {
  it('starts with today’s calories, and reads out the day that’s tapped', async () => {
    await seed({ intakes: INTAKES });
    await targets('2026-12-20');
    await open();
    expect(readout()).toBe('Calories. Thu, Dec 24: 900 of 2,050 kcal');
    await press('Wed, Dec 23: 2,000 of 2,050 kcal');
    expect(readout()).toBe('Calories. Wed, Dec 23: 2,000 of 2,050 kcal');
    expect(screen.getByText('Wed, Dec 23 · 2,000 of 2,050 kcal')).toBeTruthy();
    expect(screen).toHavePathname('/');
  });

  it.each([
    ['Protein', '150 of 144 g'],
    ['Carbs', '200 of 240 g'],
    ['Fat', '67 of 57 g'],
  ])('%s changes the bars, the targets and what’s read out', async (title, text) => {
    await seed({ intakes: INTAKES });
    await targets('2026-12-20');
    await open();
    await press(/^Wed, Dec 23: /);
    await choose(title);
    expect(readout()).toBe(`${title}. Wed, Dec 23: ${text}`);
    expect(screen.getByRole('button', { name: `Show: ${title}` })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: title }).props.accessibilityState.checked).toBe(true);
    await layOut();
    expect(screen.getByTestId('bar-target-2026-12-23', { includeHiddenElements: true })).toBeTruthy();
  });

  it('is in kJ for an account in kJ', async () => {
    await seed({ intakes: INTAKES, profile: { unit_energy: 'kj' } });
    await targets('2026-12-20');
    await open();
    expect(readout()).toBe('Calories. Thu, Dec 24: 3,766 of 8,577 kJ');
  });

  it('has empty bars for days to come, and no lines before there were targets', async () => {
    await seed({ intakes: INTAKES, targets: null, program: null });
    await targets('2026-12-23');
    await open();
    await layOut();
    const at = (id: string) => screen.queryByTestId(id, { includeHiddenElements: true });
    expect(at('bar-2026-12-25')!.props.height).toBe(0);
    expect(at('bar-2026-12-22')!.props.height).toBeGreaterThan(0);
    expect(at('bar-target-2026-12-22')).toBeNull();
    expect(at('bar-target-2026-12-23')).toBeTruthy();
    expect(screen.getByLabelText('Tue, Dec 22: 1,840 kcal')).toBeTruthy();
  });
});

describe('Trends', () => {
  it('has the newest weight trend and expenditure, which open Body and Strategy', async () => {
    await seed();
    await open();
    expect(screen.getByLabelText(/^Weight Trend: \d+\.\d kg, from \d+\.\d kg on Fri, Dec 18$/)).toBeTruthy();
    await press(/^Expenditure: \d,\d{3} kcal, from \d,\d{3} kcal on Fri, Dec 18$/);
    expect(screen).toHavePathname('/strategy');
    await act(async () => router.navigate('/'));
    await press(/^Weight Trend: /);
    expect(screen).toHavePathname('/body');
  });

  it('is in lb and kJ for an account that uses them', async () => {
    await seed({ profile: { unit_mass: 'lb', unit_energy: 'kj' } });
    await open();
    expect(screen.getByLabelText(/^Weight Trend: 17\d\.\d lb, from 1[78]\d\.\d lb/)).toBeTruthy();
    expect(screen.getByLabelText(/^Expenditure: \d+,\d{3} kJ/)).toBeTruthy();
  });

  it('without a weigh-in has one row, Log Weight', async () => {
    await seed({ weights: null, targets: null });
    await open();
    expect(screen.queryByText('Weight Trend')).toBeNull();
    expect(screen.queryByText('Expenditure')).toBeNull();
    await press('Log Weight');
    expect(screen).toHavePathname('/log-weight');
  });

  it('with a weigh-in but no profile to estimate from, shows the weigh-in', async () => {
    await seed({ profile: null, goal: null, program: null, targets: null, weights: { [TODAY]: 80 } });
    // Or setup would open in front of this.
    await skipSetup(dataOver(db, store), ACCOUNT);
    await open();
    expect(screen.queryByText('Log Weight')).toBeNull();
    await press('Weight: 80.0 kg');
    expect(screen).toHavePathname('/body');
  });

  it('works with one day of history', async () => {
    await seed({ days: 1, targets: TODAY });
    await open();
    expect(screen.getByLabelText(/^Weight Trend: \d+\.\d kg$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Food Logged: 1 of 7/)).toBeTruthy();
    expect(screen.getByLabelText(/^Weigh-Ins: 1 of 7/)).toBeTruthy();
  });
});

describe('Last 7 Days', () => {
  it('counts the days with food and with a weigh-in, over two weeks of the calendar', async () => {
    await seed({
      targets: null,
      program: null,
      intakes: { ...INTAKES, '2026-12-18': 2000, '2026-12-17': 2000 },
      weights: { '2026-12-19': 80, '2026-12-01': 81 },
    });
    await open();
    expect(screen.getByLabelText('Food Logged: 4 of 7, Fri, Tue, Wed, Thu')).toBeTruthy();
    expect(screen.getByLabelText('Weigh-Ins: 1 of 7, Sat')).toBeTruthy();
    // A check, not only a color.
    expect(screen.getAllByTestId('mark-yes', { includeHiddenElements: true })).toHaveLength(5);
    expect(screen.getAllByTestId('mark-no', { includeHiddenElements: true })).toHaveLength(9);
  });

  it('with nothing at all', async () => {
    await open();
    expect(screen.getByLabelText('Food Logged: 0 of 7')).toBeTruthy();
    expect(screen.getByLabelText('Weigh-Ins: 0 of 7')).toBeTruthy();
    expect(readout()).toBe('Calories. Thu, Dec 24: 0 kcal');
  });
});

describe('before the first full sync', () => {
  const NOTICE = 'Your plan appears once your whole account is on this phone.';

  it('Today works, and Trends says it’s syncing', async () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => undefined));
    await seed({ synced: false, intakes: INTAKES });
    await targets('2026-12-20');
    await open();
    expect(screen.getAllByLabelText('1,150 kcal left, 900 of 2,050')[0]).toBeTruthy();
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(screen.queryByText('Weekly Check-In')).toBeNull();
    expect(screen.queryByText('Weight Trend')).toBeNull();
    expect(screen.queryByText('Try Again')).toBeNull();
  });

  it('says why the sync stopped, and tries again', async () => {
    await seed({ synced: false });
    await open();
    await waitFor(() => expect(screen.getByText('Try Again')).toBeTruthy());
    expect(screen.getByText('Your server can’t be reached.')).toBeTruthy();
    const calls = jest.mocked(global.fetch).mock.calls.length;
    await press('Try Again');
    expect(jest.mocked(global.fetch).mock.calls.length).toBeGreaterThan(calls);
  });
});

it('at midnight moves on to the new day', async () => {
  jest.setSystemTime(new Date(2026, 11, 27, 23, 59, 30));
  await seed({ intakes: { '2026-12-27': 1500 } });
  await open();
  expect(readout()).toMatch(/^Calories\. Sun, Dec 27: 1,500 of /);
  await wait(60_000);
  expect(readout()).toMatch(/^Calories\. Mon, Dec 28: 0 of /);
  expect(screen.getByLabelText('Food Logged: 1 of 7, Sun')).toBeTruthy();
});

it('at large text puts the menu under its title', async () => {
  const window = Dimensions.get('window');
  jest.spyOn(Dimensions, 'get').mockReturnValue({ ...window, fontScale: 2 });
  await seed();
  await open();
  expect(screen.getByTestId('this-week-header')).toHaveStyle({ flexDirection: 'column' });
});
