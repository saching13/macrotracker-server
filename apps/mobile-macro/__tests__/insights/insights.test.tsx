import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, type SyncTable } from '@macrotracker/shared';
import { fireEvent, screen, within } from 'expo-router/testing-library';
import { Dimensions } from 'react-native';
import { app_meta } from '../../src/db/schema';
import type { MacroData } from '../../src/data/macro-data';
import { skipSetup } from '../../src/data/plan-actions';
import { macroDomain } from '../../src/sync/domain';
import type * as SyncProvider from '../../src/sync/provider';
import { ACCOUNT, openDb } from '../../test/app';
import { doublePress, openApp, press, seed, wait } from '../../test/log-kit';
import { dataOver, type PlanSeed, seedPlan, upsertAll } from '../../test/plan-rows';
import { sampleRow } from '../../test/rows';

/*
 * Insights in the real app, over a database in memory with no server. It's
 * Tuesday, December 22, 2026, 4:20 PM where the phone is.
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

// Saving can be made to fail.
let mockFails = false;
jest.mock('../../src/sync/provider', () => {
  const real = jest.requireActual<typeof SyncProvider>('../../src/sync/provider');
  const { useMemo } = jest.requireActual<{ useMemo: <T>(f: () => T, deps: unknown[]) => T }>('react');
  return {
    ...real,
    useLocalWrite: () => {
      const write = real.useLocalWrite();
      return useMemo(
        () =>
          write &&
          ((w: Parameters<typeof write>[0]) =>
            mockFails ? Promise.reject(new Error('The phone is out of space.')) : write(w)),
        [write],
      );
    },
  };
});

const TODAY = '2026-12-22';
let data: MacroData;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  mockFails = false;
  await seed();
  const db = (await openDb()) as SyncDb;
  const store = new SqliteStore<SyncTable>(db, macroDomain, { uuid: () => crypto.randomUUID() });
  data = dataOver(db, store, { accountId: ACCOUNT });
});
afterEach(() => jest.restoreAllMocks());

/** 2,050 kcal a day all year. */
const target = (more: object = {}) =>
  data.write(
    upsertAll('targets', [
      sampleRow('targets', {
        effective_date: '2020-01-01',
        generated_at: '2020-01-01T08:00:00.000Z',
        weekday: null,
        kcal: 2050,
        protein_g: 144,
        carb_g: 240,
        fat_g: 57,
        ...more,
      }) as never,
    ]),
  );
const open = async (s: PlanSeed = {}, withTarget = true) => {
  await seedPlan(data, { targets: null, ...s });
  if (withTarget) await target();
  await openApp('/insights');
};
const text = (t: string | RegExp) => screen.queryAllByText(t).length > 0;
const label = (id: string) => screen.getByTestId(id).props.accessibilityLabel as string;
const choose = async (name: string) => {
  await fireEvent.press(screen.getByRole('tab', { name }));
  await wait(50);
};
const chosen = () =>
  screen
    .getAllByRole('tab')
    .filter((t) => t.props.accessibilityState.selected)
    .map((t) => within(t).getByText(/./).props.children as string);
const layOut = async (id: string) =>
  fireEvent(screen.getByTestId(id), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 326, height: 300 } },
  });
/** How many SVG nodes there are. */
const drawn = (node: unknown): number => {
  if (Array.isArray(node)) return node.reduce<number>((n, child) => n + drawn(child), 0);
  if (node === null || typeof node !== 'object') return 0;
  const { type, children } = node as { type?: string; children?: unknown };
  return (type?.startsWith('RNSVG') ? 1 : 0) + drawn(children ?? null);
};
const headers = () => screen.getAllByRole('header').map((h) => h.props.children as string);

describe('the sections', () => {
  it('are all there, with their values in words', async () => {
    await open();
    expect(headers()).toEqual(
      expect.arrayContaining(['Energy', 'On Target', 'Weight', 'Average Macros', 'Weeks']),
    );
    expect(label('energy-chart')).toMatch(
      /^Energy, last 30 days\. Mon, Dec 21 · Within 10% of target: Eaten 2,\d{3} kcal, Target 2,050 kcal, Expenditure \d,\d{3} kcal$/,
    );
    expect(label('weight-chart')).toMatch(
      /^Weight, last 30 days\. Tue, Dec 22: Trend \d\d\.\d kg, Weigh-In \d\d\.\d kg$/,
    );
    expect(
      screen.getByLabelText(/^Trend weight now: \d\d\.\d kg, −\d\.\d kg since Mon, Nov 23$/),
    ).toBeTruthy();
    expect(screen.getByLabelText('Within 10%: 24 of 29 days')).toBeTruthy();
    expect(screen.getByLabelText('10–25% Off: 5 of 29 days')).toBeTruthy();
    expect(screen.getByLabelText('Over 25% Off: 0 of 29 days')).toBeTruthy();
    expect(screen.getByLabelText(/^Calories: 2,\d{3} kcal, target 2,050 kcal$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Protein: 15\d g, target 144 g$/)).toBeTruthy();
  });

  it('a touch on a chart shows that day', async () => {
    await open({ intakes: { '2026-12-21': 2100, '2026-11-23': 1000 } });
    await layOut('energy-chart');
    const chart = within(screen.getByTestId('energy-chart'));
    await fireEvent.press(chart.getByTestId('series-plot'), { nativeEvent: { locationX: 2 } });
    expect(chart.getByText('Mon, Nov 23 · Over 25% off target')).toBeTruthy();
    expect(chart.getByText('1,000 kcal')).toBeTruthy();
  });

  it('is in kilojoules and pounds, for screen readers too', async () => {
    await open({ profile: { unit_energy: 'kj', unit_mass: 'lb' } });
    expect(label('energy-chart')).toMatch(/Eaten \d,\d{3} kJ, Target 8,577 kJ, Expenditure \d+,\d{3} kJ$/);
    expect(label('weight-chart')).toMatch(/Trend 1\d\d\.\d lb, Weigh-In 1\d\d\.\d lb$/);
    expect(screen.queryByText(/\b(kcal|kg)\b/)).toBeNull();
    expect(screen.queryByLabelText(/\b(kcal|kg)\b/)).toBeNull();
  });

  it('weeks are newest first, each one element', async () => {
    await open({ days: 16 });
    const weeks = screen.getAllByTestId(/^week-[\d-]+$/).map((w) => w.props.accessibilityLabel as string);
    expect(weeks[0]).toMatch(
      /^Dec 21 – Dec 27, 1 of 1 day logged, Eaten 2,\d{3} kcal, Target 2,050 kcal, Expenditure \d,\d{3} kcal, Trend [−+]?\d\.\d kg$/,
    );
    expect(weeks[1]).toMatch(/^Dec 14 – Dec 20, 7 of 7 days logged, /);
    expect(weeks).toHaveLength(3);
  });

  it('on a Monday says the week has just started', async () => {
    jest.setSystemTime(new Date(2026, 11, 21, 9));
    await open({ days: 5 });
    expect(label('week-2026-12-21')).toMatch(/^Dec 21 – Dec 27, Started today, /);
  });

  it('puts a week’s values under each other at large text', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
    await open({ days: 5 });
    expect(screen.getByTestId('week-2026-12-21-values')).toHaveStyle({ flexDirection: 'column' });
  });
});

describe('the range', () => {
  it('starts at 30 days, and is kept in the account', async () => {
    await open();
    expect(chosen()).toEqual(['30 Days']);
    expect(screen.getAllByRole('tab').map((t) => within(t).getByText(/./).props.children)).toEqual([
      '30 Days',
      '90 Days',
      'Year',
      'All',
    ]);
    await choose('90 Days');
    expect(chosen()).toEqual(['90 Days']);
    expect(label('energy-chart')).toMatch(/^Energy, last 90 days\. /);
    const rows = (await openDb()).select().from(app_meta).all();
    expect(rows).toContainEqual(expect.objectContaining({ key: 'insights_range', value: 'days90' }));
  });

  it('says why it couldn’t be saved, and stays', async () => {
    await open();
    mockFails = true;
    await choose('Year');
    expect(text('The phone is out of space.')).toBe(true);
    expect(chosen()).toEqual(['30 Days']);
    mockFails = false;
    await choose('Year');
    expect(text('The phone is out of space.')).toBe(false);
    expect(chosen()).toEqual(['Year']);
  });

  it('a year says its bars are weekly averages', async () => {
    await open({ days: 40 });
    expect(text(/week’s average/)).toBe(false);
    await choose('Year');
    expect(label('energy-chart')).toMatch(
      /^Energy, weekly averages, last 365 days\. Week of Mon, Dec 21, daily average: /,
    );
    expect(text(/Each bar is a week’s average, over the days you logged\./)).toBe(true);
  });

  it('three years are few shapes, and only the weeks near the screen', async () => {
    await open({ days: 3 * 365 });
    await choose('All');
    await layOut('energy-chart');
    await layOut('weight-chart');
    expect(screen.getAllByTestId('grouped-row').length).toBeLessThan(40);
    const shapes = drawn(screen.toJSON());
    expect(shapes).toBeGreaterThan(5);
    expect(shapes).toBeLessThan(80);
    expect(label('weight-chart')).toMatch(/^Weight, all days\. /);
  });
});

describe('what’s missing', () => {
  it('before the first sync says so, and why it stopped', async () => {
    await open({ synced: false });
    expect(text('Your plan appears once your whole account is on this phone.')).toBe(true);
    expect(text('Your server can’t be reached.')).toBe(true);
    expect(screen.queryByTestId('energy-chart')).toBeNull();
    expect(screen.queryAllByRole('tab')).toEqual([]);
  });

  it('without a profile offers setup, and shows what was eaten', async () => {
    await seedPlan(data, { profile: null, goal: null, program: null, targets: null });
    // Or setup would open in front of this.
    await skipSetup(data, ACCOUNT);
    await openApp('/insights');
    expect(label('energy-chart')).toMatch(/Eaten 2,\d{3} kcal, Target No target, Expenditure No estimate$/);
    expect(headers()).not.toContain('Weight');
    expect(headers()).not.toContain('On Target');
    // No columns that would only have dashes.
    const week = within(screen.getByTestId('week-2026-12-21-values'));
    expect(week.getByText('Eaten')).toBeTruthy();
    expect(week.queryByText('Target')).toBeNull();
    expect(week.queryByText('Expenditure')).toBeNull();
    expect(week.queryByText('Trend')).toBeNull();
    await press(/^Set Up Your Plan/);
    expect(screen).toHavePathname('/setup');
  });

  it('with nothing logged offers food and a weigh-in', async () => {
    await open({ weights: null, intakes: null });
    expect(text('No insights yet.')).toBe(true);
    expect(screen.queryByTestId('energy-chart')).toBeNull();
    expect(chosen()).toEqual(['30 Days']);
    await doublePress(/^Log Weight/);
    expect(screen).toHavePathname('/log-weight');
    await press('Cancel');
    expect(screen).toHavePathname('/insights');
    await press(/^Log Food/);
    expect(screen).toHavePathname('/log-food');
  });

  it('with only older days says this range has none', async () => {
    await open({ weights: null, intakes: { [addDays(TODAY, -60)]: 2000 } });
    expect(text('Nothing to show in this range yet.')).toBe(true);
    await choose('90 Days');
    expect(text('Nothing to show in this range yet.')).toBe(false);
    expect(label('energy-chart')).toMatch(/Eaten 2,000 kcal/);
  });

  it('without a weigh-in offers one in place of the weight', async () => {
    await open({ weights: null });
    expect(screen.queryByTestId('weight-chart')).toBeNull();
    await press(/^Log Weight/);
    expect(screen).toHavePathname('/log-weight');
  });

  it('without food offers it in place of what’s counted from it', async () => {
    await open({ intakes: null });
    expect(label('energy-chart')).toMatch(/Eaten Not over yet/);
    expect(headers()).not.toContain('Average Macros');
    await press(/^Log Food/);
    expect(screen).toHavePathname('/log-food');
  });

  it('without targets offers Strategy', async () => {
    await open({ goal: null, program: null }, false);
    // The Dashboard under it has a row of that name too.
    await press('Set Up Targets, See how close you come each day');
    expect(screen).toHavePathname('/strategy');
  });

  it('a target of 0 counts no day', async () => {
    await seedPlan(data, { targets: null });
    await target({ kcal: 0 });
    await openApp('/insights');
    expect(text('No finished day has both food and a calorie target yet.')).toBe(true);
  });
});

describe('on the Dashboard', () => {
  it('a row under Trends opens it once for two taps', async () => {
    await seedPlan(data);
    await openApp('/');
    await doublePress('Insights');
    expect(screen).toHavePathname('/insights');
    expect(screen.getAllByTestId('energy-chart')).toHaveLength(1);
  });

  it.each<[string, PlanSeed]>([
    ['a weigh-in', { weights: null }],
    ['a profile', { profile: null, goal: null, program: null, targets: null }],
  ])('is there without %s', async (_, s) => {
    await seedPlan(data, s);
    await skipSetup(data, ACCOUNT);
    await openApp('/');
    await press('Insights');
    expect(screen).toHavePathname('/insights');
  });

  it('isn’t before the first sync', async () => {
    await seedPlan(data, { synced: false });
    await openApp('/');
    expect(screen.queryByLabelText('Insights')).toBeNull();
  });
});
