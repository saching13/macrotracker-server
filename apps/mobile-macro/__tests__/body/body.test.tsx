import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncTable } from '@macrotracker/shared';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { Dimensions, Platform } from 'react-native';
import { weight_entries } from '../../src/db/schema';
import type { MacroData } from '../../src/data/macro-data';
import { skipSetup } from '../../src/data/plan-actions';
import { macroDomain } from '../../src/sync/domain';
import type * as SyncProvider from '../../src/sync/provider';
import { ACCOUNT, openDb } from '../../test/app';
import { doubleTap } from '../../test/kit';
import { answerAlerts, button, doublePress, openApp, press, seed, type, wait } from '../../test/log-kit';
import { dataOver, type PlanSeed, profileRow, seedPlan, upsertAll, weightRow } from '../../test/plan-rows';

/*
 * Body and Log Weight in the real app, over a database in memory with no
 * server. It's Tuesday, December 22, 2026, 4:20 PM where the phone is.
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

let mockPicker: { value: Date; maximumDate?: Date; pick: (to: Date) => void };
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: (p: { value: Date; maximumDate?: Date; onValueChange: (e: unknown, d: Date) => void }) => {
    mockPicker = { value: p.value, maximumDate: p.maximumDate, pick: (to) => p.onValueChange({}, to) };
    return null;
  },
}));

// Saving can be made to fail, or to wait.
let mockBeforeWrite: (() => Promise<void>) | null = null;
let mockWrite: ReturnType<typeof SyncProvider.useLocalWrite>;
jest.mock('../../src/sync/provider', () => {
  const real = jest.requireActual<typeof SyncProvider>('../../src/sync/provider');
  const { useMemo } = jest.requireActual<{ useMemo: <T>(f: () => T, deps: unknown[]) => T }>('react');
  return {
    ...real,
    useLocalWrite: () => {
      const write = real.useLocalWrite();
      mockWrite = write;
      return useMemo(
        () =>
          write &&
          (async (w: Parameters<typeof write>[0]) => {
            await mockBeforeWrite?.();
            await write(w);
          }),
        [write],
      );
    },
  };
});

const TODAY = '2026-12-22';
const date = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
let data: MacroData;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  mockBeforeWrite = null;
  await seed();
  const db = (await openDb()) as SyncDb;
  const store = new SqliteStore<SyncTable>(db, macroDomain, { uuid: () => crypto.randomUUID() });
  data = dataOver(db, store, { accountId: ACCOUNT });
});
afterEach(() => jest.restoreAllMocks());

const plan = (more: PlanSeed = {}) => seedPlan(data, { intakes: null, ...more });
const saved = async () => (await openDb()).select().from(weight_entries).all();
const added = async () => (await saved()).filter((r) => !r.id.startsWith('weight-'));
const text = (t: string | RegExp) => screen.queryAllByText(t).length > 0;
const isOff = (name: string) => button(name).props.accessibilityState?.disabled === true;

describe('Body', () => {
  it('shows the trend now, 30 days of it, and every weigh-in by month', async () => {
    await plan({ days: 40 });
    await openApp('/body');
    expect(screen.getByLabelText(/^Trend weight now: \d\d\.\d kg$/)).toBeTruthy();
    const chart = screen.getByLabelText(/^Weight trend, last 30 days\. /);
    expect(chart.props.accessibilityLabel).toMatch(/Tue, Dec 22: Trend \d\d\.\d kg, weigh-in \d\d\.\d kg$/);
    expect(within(chart).getByText('Mon, Nov 23')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'December' })).toBeTruthy();
    expect(screen.getByLabelText(/^Tue, Dec 22: \d\d\.\d kg$/)).toBeTruthy();
  });

  it('shows pounds, for screen readers too', async () => {
    await plan({ profile: { unit_mass: 'lb' }, weights: { [TODAY]: 80 } });
    await openApp('/body');
    expect(screen.getByLabelText('Trend weight now: 176.4 lb')).toBeTruthy();
    expect(screen.getByLabelText('Tue, Dec 22: 176.4 lb')).toBeTruthy();
    expect(screen.queryByText(/\bkg\b/)).toBeNull();
    expect(screen.queryByLabelText(/\bkg\b/)).toBeNull();
  });

  it('says which came from Apple Health', async () => {
    await plan({ weights: { [TODAY]: 80 } });
    await data.write(
      upsertAll('weight_entries', [
        weightRow('2026-12-21', 81, { source: 'import', health_uuid: 'A-1' }),
        weightRow('2026-12-20', 82, { source: 'import' }),
      ]),
    );
    await openApp('/body');
    expect(screen.getAllByText('From Apple Health')).toHaveLength(1);
    expect(screen.getByLabelText('Mon, Dec 21: 81.0 kg, From Apple Health')).toBeTruthy();
  });

  it('renders only the rows near the screen, of three years', async () => {
    await plan({ days: 1000 });
    await openApp('/body');
    expect(screen.getAllByTestId('grouped-row').length).toBeLessThan(100);
  });

  it('has an empty state, and no trend', async () => {
    await plan({ weights: null });
    await openApp('/body');
    expect(text('No weigh-ins yet.')).toBe(true);
    expect(screen.queryByLabelText(/^Trend weight/)).toBeNull();
  });

  it('before the first sync shows weigh-ins but no trend, and why it stopped', async () => {
    await plan({ synced: false, weights: { [TODAY]: 80 } });
    await openApp('/body');
    expect(screen.getByLabelText('Tue, Dec 22: 80.0 kg')).toBeTruthy();
    expect(text('Your plan appears once your whole account is on this phone.')).toBe(true);
    expect(screen.queryByLabelText(/^Trend weight/)).toBeNull();
    // The test's server is offline.
    expect(text('Your server can’t be reached.')).toBe(true);
    const asked = (global.fetch as jest.Mock).mock.calls.length;
    await press('Try Again');
    expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(asked);
  });

  it('before the first sync doesn’t say there are no weigh-ins', async () => {
    await plan({ synced: false, weights: null });
    await openApp('/body');
    expect(text('No weigh-ins yet.')).toBe(false);
  });

  it('without a profile offers setup in place of the trend', async () => {
    await plan({ profile: null, goal: null, program: null, targets: null, weights: { [TODAY]: 80 } });
    // Or setup would open in front of this.
    await skipSetup(data, ACCOUNT);
    await openApp('/body');
    expect(screen.queryByLabelText(/^Trend weight/)).toBeNull();
    await press(/^Set Up Your Plan/);
    expect(screen).toHavePathname('/setup');
  });

  it('opens one Log Weight for two taps', async () => {
    await plan();
    await openApp('/body');
    await act(async () => doubleTap(screen.getByRole('menuitem', { name: 'Log Weight' })));
    await wait(50);
    expect(screen).toHavePathname('/log-weight');
    await press('Cancel');
    expect(screen).toHavePathname('/body');
  });

  it('deletes from the menu, and Undo brings back the same row', async () => {
    await plan({ weights: { [TODAY]: 80, '2026-12-21': 81 } });
    const before = await saved();
    await openApp('/body');
    await fireEvent.press(screen.getAllByRole('menuitem', { name: 'Delete Weigh-In' })[0]!);
    await wait(50);
    expect((await saved()).map((r) => r.id)).toEqual(['weight-2026-12-21']);
    expect(text('Weigh-in deleted')).toBe(true);
    await press('Undo');
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect((await saved()).sort(byId)).toEqual(before.sort(byId));
    expect(screen.queryByLabelText('Undo')).toBeNull();
  });

  it('deletes by a swipe or a screen reader’s action; Undo goes after six seconds', async () => {
    await plan({ weights: { [TODAY]: 80, '2026-12-21': 81 } });
    await openApp('/body');
    await press('Delete weigh-in, Tue, Dec 22, 80.0 kg');
    expect(await saved()).toHaveLength(1);
    await fireEvent(screen.getByLabelText('Mon, Dec 21: 81.0 kg'), 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    });
    await wait(50);
    expect(await saved()).toHaveLength(0);
    expect(text('2 weigh-ins deleted')).toBe(true);
    await wait(5_800);
    expect(text('2 weigh-ins deleted')).toBe(true);
    await wait(400);
    expect(text('2 weigh-ins deleted')).toBe(false);
  });

  it('puts the weight under the date at large text', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
    await plan({ weights: { [TODAY]: 80 } });
    await openApp('/body');
    expect(screen.getByTestId('weight-weight-2026-12-22-content')).toHaveStyle({ flexDirection: 'column' });
  });
});

describe('Log Weight', () => {
  const openSheet = async (more: PlanSeed = {}) => {
    await plan({ weights: { '2026-12-20': 81 }, ...more });
    await openApp('/body');
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Log Weight' }));
    await wait(50);
  };
  const field = () => screen.getByLabelText(/^Weight \(/);

  it('starts on today with the last weight as the placeholder, and Save off', async () => {
    await openSheet();
    expect(field().props).toMatchObject({
      accessibilityLabel: 'Weight (kg)',
      placeholder: '81.0',
      autoFocus: true,
      keyboardType: 'decimal-pad',
    });
    expect(date(mockPicker.value)).toBe('2026-12-22');
    expect(date(mockPicker.maximumDate!)).toBe('2026-12-22');
    expect(isOff('Save')).toBe(true);
    for (const t of ['0', '.', 'abc', '1/0']) {
      await type(/^Weight \(/, t);
      expect(isOff('Save')).toBe(true);
    }
    expect(await added()).toEqual([]);
  });

  it('saves "72,5" as kg, today, and closes', async () => {
    await openSheet();
    await type(/^Weight \(/, '72,5');
    await press('Save');
    expect(await added()).toMatchObject([
      { local_date: TODAY, weight_kg: 72.5, source: 'manual', health_uuid: null },
    ]);
    expect(screen).toHavePathname('/body');
    expect(screen.getByLabelText('Tue, Dec 22: 72.5 kg')).toBeTruthy();
  });

  it('saves "160.2" lb as kg', async () => {
    await openSheet({ profile: { unit_mass: 'lb' } });
    expect(field().props.placeholder).toBe('178.6');
    await type('Weight (lb)', '160.2');
    await press('Save');
    const [row] = await added();
    expect(row!.weight_kg).toBeCloseTo(72.666, 3);
  });

  it.each(['5', '700'])('%s kg is out of range, and the sheet stays', async (typed) => {
    await openSheet();
    await type(/^Weight \(/, typed);
    expect(text(/^Enter a weight/)).toBe(false);
    await press('Save');
    expect(text('Enter a weight between 20 and 500 kg.')).toBe(true);
    expect(await added()).toEqual([]);
    await type(/^Weight \(/, '70');
    expect(text(/^Enter a weight/)).toBe(false);
    await press('Save');
    expect(await added()).toHaveLength(1);
  });

  it('says the range in pounds', async () => {
    await openSheet({ profile: { unit_mass: 'lb' } });
    await type('Weight (lb)', '44');
    await press('Save');
    expect(text('Enter a weight between 44.1 and 1,102.3 lb.')).toBe(true);
    await type('Weight (lb)', '44.1');
    await press('Save');
    expect(await added()).toHaveLength(1);
  });

  it('logs to a past date, and says when the day already has a weigh-in', async () => {
    await openSheet();
    const note = /already has a weigh-in/;
    expect(text(note)).toBe(false);
    await act(async () => mockPicker.pick(new Date(2026, 11, 20, 12)));
    expect(date(mockPicker.value)).toBe('2026-12-20');
    expect(text(note)).toBe(true);
    await type(/^Weight \(/, '80');
    await press('Save');
    expect(await added()).toMatchObject([{ local_date: '2026-12-20', weight_kg: 80 }]);
    expect(await saved()).toHaveLength(2);
  });

  it('open over midnight, saves to the new day', async () => {
    await openSheet();
    await type(/^Weight \(/, '80');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 0, 5)));
    // At the tap, whether or not the screen has noticed.
    await press('Save');
    expect(await added()).toMatchObject([{ local_date: '2026-12-23' }]);
  });

  it('shows the new day after midnight', async () => {
    await openSheet();
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 0, 5)));
    await wait(61_000);
    expect(date(mockPicker.value)).toBe('2026-12-23');
    // The system's picker may report the day it was just given; that isn't a choice.
    await act(async () => mockPicker.pick(new Date(2026, 11, 23, 12)));
    await act(async () => jest.setSystemTime(new Date(2026, 11, 24, 0, 0, 5)));
    await wait(61_000);
    expect(date(mockPicker.value)).toBe('2026-12-24');
  });

  it('keeps a chosen date past midnight', async () => {
    await openSheet();
    await act(async () => mockPicker.pick(new Date(2026, 11, 21, 12)));
    await type(/^Weight \(/, '80');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 0, 5)));
    await wait(61_000);
    expect(date(mockPicker.value)).toBe('2026-12-21');
    await press('Save');
    expect(await added()).toMatchObject([{ local_date: '2026-12-21' }]);
  });

  it('on Android the date opens the system’s dialog, which closes when answered', async () => {
    await openSheet();
    mockPicker = undefined as never;
    jest.replaceProperty(Platform, 'OS', 'android');
    await type(/^Weight \(/, '80');
    expect(mockPicker).toBeUndefined();
    await press('Date: Tue, Dec 22');
    await act(async () => mockPicker.pick(new Date(2026, 11, 20, 12)));
    mockPicker = undefined as never;
    await type(/^Weight \(/, '81');
    expect(mockPicker).toBeUndefined();
    expect(button('Date: Sun, Dec 20')).toBeTruthy();
  });

  it('Cancel asks only when something is typed', async () => {
    await openSheet();
    await type(/^Weight \(/, '80');
    const titles = answerAlerts('Cancel');
    await press('Cancel');
    expect(titles).toEqual(['Discard Changes?']);
    expect(screen).toHavePathname('/log-weight');
    expect(field().props.value).toBe('80');
    await type(/^Weight \(/, '');
    await press('Cancel');
    expect(titles).toHaveLength(1);
    expect(screen).toHavePathname('/body');
    expect(await added()).toEqual([]);
  });

  it('two taps on Save log once', async () => {
    await openSheet();
    await type(/^Weight \(/, '80');
    await doublePress('Save');
    expect(await added()).toHaveLength(1);
    expect(screen).toHavePathname('/body');
  });

  it('a failed save stays open with what was typed, says why, and can be tried again', async () => {
    await openSheet();
    await type(/^Weight \(/, '80');
    mockBeforeWrite = () => Promise.reject(new Error('The phone is out of space.'));
    await press('Save');
    expect(text('The phone is out of space.')).toBe(true);
    expect(field().props.value).toBe('80');
    const titles = answerAlerts('Cancel');
    await press('Cancel');
    expect(titles).toEqual(['Discard Changes?']);
    mockBeforeWrite = null;
    await press('Save');
    expect(await added()).toHaveLength(1);
    expect(screen).toHavePathname('/body');
  });

  it('keeps reading what’s typed in the unit it was typed in', async () => {
    // Or setup would open in front of this.
    await skipSetup(data, ACCOUNT);
    await openSheet({ profile: null, goal: null, program: null, targets: null });
    await type('Weight (kg)', '80');
    // Another device's change arrives.
    await act(() => mockWrite!(upsertAll('user_profile', [profileRow({ unit_mass: 'lb' })])));
    await wait(50);
    expect(field().props.accessibilityLabel).toBe('Weight (kg)');
    await press('Save');
    expect(await added()).toMatchObject([{ weight_kg: 80 }]);
  });

  it('opened by a link, works before the first sync', async () => {
    await plan({ synced: false, weights: null });
    await openApp('/log-weight');
    await type(/^Weight \(/, '80');
    await press('Save');
    expect(await added()).toHaveLength(1);
    expect(router.canGoBack()).toBe(false);
  });
});
