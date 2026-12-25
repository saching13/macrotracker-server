import { SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import { addDays, type SyncRow, type SyncTable } from '@macrotracker/shared';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { Dimensions } from 'react-native';
import type * as AddPhoto from '../../src/photos/ui/add-photo';
import { app_meta, body_metric_entries } from '../../src/db/schema';
import type { MacroData } from '../../src/data/macro-data';
import { skipSetup } from '../../src/data/plan-actions';
import { macroDomain } from '../../src/sync/domain';
import type * as SyncProvider from '../../src/sync/provider';
import { ACCOUNT, openDb } from '../../test/app';
import { doubleTap } from '../../test/kit';
import { answerAlerts, button, doublePress, openApp, press, seed, type, wait } from '../../test/log-kit';
import { dataOver, type PlanSeed, seedPlan, upsertAll } from '../../test/plan-rows';

/*
 * Measurements in the real app, over a database in memory with no server.
 * It's Tuesday, December 22, 2026, 4:20 PM where the phone is.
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

const mockAddPhoto = jest.fn((_: string) => Promise.resolve());
jest.mock('../../src/photos/ui/add-photo', (): typeof AddPhoto => ({ useAddPhoto: () => mockAddPhoto }));

// Saving can be made to fail, and is counted.
let mockBeforeWrite: (() => Promise<void>) | null = null;
let mockWrites = 0;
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
          (async (w: Parameters<typeof write>[0]) => {
            await mockBeforeWrite?.();
            mockWrites++;
            await write(w);
          }),
        [write],
      );
    },
  };
});

const TODAY = '2026-12-22';
type Row = SyncRow<'body_metric_entries'>;
const row = (metric: string, date: string, value: number, more: Partial<Row> = {}): Row => ({
  id: `${metric}-${date}`,
  local_date: date,
  metric,
  value,
  source: 'manual',
  health_uuid: null,
  created_at: `${date}T07:00:00.000Z`,
  ...more,
});
let data: MacroData;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  mockBeforeWrite = null;
  mockWrites = 0;
  mockAddPhoto.mockClear();
  await seed();
  const db = (await openDb()) as SyncDb;
  const store = new SqliteStore<SyncTable>(db, macroDomain, { uuid: () => crypto.randomUUID() });
  data = dataOver(db, store, { accountId: ACCOUNT });
});
afterEach(() => jest.restoreAllMocks());

const setMeta = (key: 'body_metrics_visible' | 'body_metrics_pinned', value: string[]) =>
  data.write([{ table: 'app_meta', op: 'upsert', row: { key, value: JSON.stringify(value) } }]);
/** An account with a weigh-in today and these measurements. */
async function start(
  url: string,
  rows: Row[] = [],
  { visible, pinned, ...plan }: PlanSeed & { visible?: string[]; pinned?: string[] } = {},
) {
  await seedPlan(data, { intakes: null, weights: { [TODAY]: 80 }, ...plan });
  if (visible) await setMeta('body_metrics_visible', visible);
  if (pinned) await setMeta('body_metrics_pinned', pinned);
  await data.write(upsertAll('body_metric_entries', rows));
  await openApp(url);
}
const saved = async () => (await openDb()).select().from(body_metric_entries).all();
const values = async () =>
  Object.fromEntries((await saved()).map((r) => [`${r.metric} ${r.local_date}`, r.value]));
const setting = async (key: string) =>
  JSON.parse(
    (await openDb())
      .select()
      .from(app_meta)
      .all()
      .find((m) => m.key === key)?.value ?? 'null',
  );
const text = (t: string | RegExp) => screen.queryAllByText(t).length > 0;
const isOff = (name: string) => button(name).props.accessibilityState?.disabled === true;
const pickItem = async (name: string) => {
  await fireEvent.press(screen.getAllByRole('menuitem', { name })[0]!);
  await wait(50);
};
const field = (label: string) => screen.getByLabelText(label);
/** The rows of measurements on the screen in front, as a screen reader says them. */
const metricRows = () =>
  screen.getAllByTestId(/^metric-\w+$/).map((r) => r.props.accessibilityLabel as string);

describe('Body', () => {
  it('lists the measurements shown, pinned first, with value, date and change', async () => {
    await start(
      '/body',
      [
        row('waist', '2026-12-15', 84.5),
        row('waist', TODAY, 84),
        row('hips', '2026-12-20', 99),
        row('chest', TODAY, 101),
      ],
      { visible: ['hips', 'waist', 'neck', 'body_fat'], pinned: ['waist'] },
    );
    expect(metricRows()).toEqual([
      'Waist, pinned: 84.0 cm, Tue, Dec 22, −0.5 cm since Tue, Dec 15',
      'Neck: Not measured yet',
      'Hips: 99.0 cm, Sun, Dec 20',
      'Body Fat: Not measured yet',
    ]);
    const pinned = within(screen.getByTestId('metric-waist'));
    expect(pinned.getByText('Pinned · Tue, Dec 22')).toBeTruthy();
    expect(pinned.getByText('84.0 cm\n−0.5 cm')).toBeTruthy();
    // Under the trend, over the weigh-ins.
    const headers = screen.getAllByRole('header').map((h) => h.props.children as string);
    expect(headers.filter((h) => ['Weight Trend', 'Measurements', 'December'].includes(h))).toEqual([
      'Weight Trend',
      'Measurements',
      'December',
    ]);
  });

  it('puts the value under the name at large text', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
    await start('/body', [row('waist', TODAY, 84)]);
    expect(screen.getByTestId('metric-waist-content')).toHaveStyle({ flexDirection: 'column' });
  });

  it('its rows open the measurement, the form and all of them', async () => {
    await start('/body');
    await press(/^Waist, pinned/);
    expect(screen).toHavePathname('/metric/waist');
    await act(async () => router.back());
    await press('All Measurements');
    expect(screen).toHavePathname('/measurements');
    await act(async () => router.back());
    await doublePress('Log Measurements');
    expect(screen).toHavePathname('/measure');
    await press('Cancel');
    expect(screen).toHavePathname('/body');
  });

  it('+ is a menu: Log Weight, Log Measurements, and a photo from either place', async () => {
    await start('/body');
    await act(async () => doubleTap(screen.getByRole('menuitem', { name: 'Log Measurements' })));
    await wait(50);
    expect(screen).toHavePathname('/measure');
    await press('Cancel');
    expect(screen).toHavePathname('/body');
    await pickItem('Take Photo');
    await pickItem('Choose Photo');
    expect(mockAddPhoto.mock.calls).toEqual([['camera'], ['library']]);
    await pickItem('Log Weight');
    expect(screen).toHavePathname('/log-weight');
  });

  it('shows them without a weigh-in, and before the first sync', async () => {
    await start('/body', [row('waist', TODAY, 84)], { weights: null, synced: false });
    expect(metricRows()).toContain('Waist, pinned: 84.0 cm, Tue, Dec 22');
  });
});

describe('All Measurements', () => {
  it('has pinned ones, then the groups, then hidden ones that have values', async () => {
    await start('/measurements', [row('waist', TODAY, 84), row('calf_left', '2026-11-02', 38)], {
      visible: ['waist', 'hips', 'waist_to_hip'],
      pinned: ['waist'],
    });
    const headers = screen.getAllByRole('header').map((h) => h.props.children as string);
    expect(headers.slice(-4)).toEqual(['Pinned', 'Upper Body', 'Ratios', 'Not Shown']);
    expect(metricRows().slice(-4)).toEqual([
      'Waist, pinned: 84.0 cm, Tue, Dec 22',
      'Hips: Not measured yet',
      'Waist-to-Hip: From waist and hips',
      'Left Calf: 38.0 cm, Mon, Nov 2',
    ]);
  });

  it('opens Measurements Shown, with a way back out', async () => {
    await start('/measurements');
    await press('Measurements Shown');
    expect(screen).toHavePathname('/measurements-shown');
    await act(async () => router.back());
    expect(screen).toHavePathname('/settings');
    await press('Close');
    expect(screen).toHavePathname('/measurements');
  });
});

describe('Log Measurements', () => {
  const sheet = async (rows: Row[] = [], more: Parameters<typeof start>[2] = {}) => {
    await start('/body', rows, more);
    await act(async () => router.push('/measure'));
    await wait(50);
  };

  it('has a field for each one shown, by group, with its unit and tip; ratios have none', async () => {
    await sheet([], { visible: ['neck', 'bicep_left', 'lean_mass', 'body_fat', 'waist_to_hip'] });
    for (const label of ['Neck (cm)', 'Left Biceps (cm)', 'Body Fat (%)', 'Lean Mass (kg)']) {
      expect(field(label).props.value).toBe('');
    }
    expect(screen.queryByLabelText(/^Waist-to-Hip \(/)).toBeNull();
    expect(field('Neck (cm)').props.accessibilityHint).toBe('Just below the Adam’s apple.');
    expect(screen.getByText('Just below the Adam’s apple.', { includeHiddenElements: true })).toBeTruthy();
    for (const group of ['Upper Body', 'Arms', 'Body Composition']) {
      expect(screen.getByRole('header', { name: group })).toBeTruthy();
    }
    expect(screen.queryByRole('header', { name: 'Ratios' })).toBeNull();
    expect(isOff('Save')).toBe(true);
  });

  it('saves "84,5" and nothing for what’s empty, once for two taps', async () => {
    await sheet();
    await type('Waist (cm)', '84,5');
    await doublePress('Save');
    expect(await saved()).toMatchObject([
      { metric: 'waist', local_date: TODAY, value: 84.5, source: 'manual' },
    ]);
    expect(mockWrites).toBe(1);
    expect(screen).toHavePathname('/body');
    expect(metricRows()).toContain('Waist, pinned: 84.5 cm, Tue, Dec 22');
  });

  it('takes inches and pounds', async () => {
    await sheet([], { profile: { unit_mass: 'lb' }, visible: ['waist', 'lean_mass'] });
    await type('Waist (in)', '32.5');
    await type('Lean Mass (lb)', '140');
    await press('Save');
    const v = await values();
    expect(v[`waist ${TODAY}`]).toBeCloseTo(82.55, 6);
    expect(v[`lean_mass ${TODAY}`]).toBeCloseTo(63.503, 3);
  });

  it('shows the day’s values, and keeps the exact one of a field nobody changed', async () => {
    const waist = row('waist', TODAY, 84.123456, { source: 'health', health_uuid: 'h' });
    await sheet([waist], { profile: { unit_mass: 'lb' } });
    expect(field('Waist (in)').props.value).toBe('33.119');
    // Typed over and back again is no change either.
    await type('Waist (in)', '33');
    expect(isOff('Save')).toBe(false);
    await type('Waist (in)', '33.119');
    expect(isOff('Save')).toBe(true);
    await type('Body Fat (%)', '18');
    await press('Save');
    expect((await saved()).find((r) => r.metric === 'waist')).toEqual(waist);
    expect((await values())[`body_fat ${TODAY}`]).toBe(18);
  });

  it('an emptied field removes that day’s, duplicates too', async () => {
    await sheet([
      row('waist', TODAY, 84),
      row('waist', TODAY, 85, { id: 'older', created_at: `${TODAY}T05:00:00.000Z` }),
      row('waist', '2026-12-20', 86),
    ]);
    await type('Waist (cm)', '');
    await press('Save');
    expect((await saved()).map((r) => r.id)).toEqual(['waist-2026-12-20']);
  });

  it('another date shows its values; what was typed stays, but not an emptied field', async () => {
    await sheet([row('waist', TODAY, 84), row('waist', '2026-12-20', 86), row('hips', '2026-12-20', 99)], {
      visible: ['waist', 'hips', 'neck'],
    });
    expect(mockPicker.maximumDate!.getDate()).toBe(22);
    await type('Waist (cm)', '');
    await type('Neck (cm)', '38');
    await act(async () => mockPicker.pick(new Date(2026, 11, 20, 12)));
    expect(field('Waist (cm)').props.value).toBe('86');
    expect(field('Hips (cm)').props.value).toBe('99');
    expect(field('Neck (cm)').props.value).toBe('38');
    await press('Save');
    expect(await values()).toEqual({
      [`waist ${TODAY}`]: 84,
      'waist 2026-12-20': 86,
      'hips 2026-12-20': 99,
      'neck 2026-12-20': 38,
    });
  });

  it('out of range says the range in the person’s unit, and keeps everything', async () => {
    await sheet([], { profile: { unit_mass: 'lb' } });
    await type('Waist (in)', '1');
    await type('Body Fat (%)', '18');
    await press('Save');
    expect(text('Waist must be between 2 and 98.4 in.')).toBe(true);
    expect(await saved()).toEqual([]);
    expect(field('Body Fat (%)').props.value).toBe('18');
    await type('Waist (in)', '32');
    expect(text(/must be between/)).toBe(false);
    await press('Save');
    expect(await saved()).toHaveLength(2);
  });

  it('what can’t be read says so under its field, and Save waits', async () => {
    await sheet();
    await type('Waist (cm)', 'abc');
    expect(text('Enter a number, like 1.5 or 1/2.')).toBe(true);
    expect(isOff('Save')).toBe(true);
  });

  it('a failed save says why, keeps what was typed and can be tried again; Cancel asks', async () => {
    await sheet();
    await type('Waist (cm)', '84');
    mockBeforeWrite = () => Promise.reject(new Error('The phone is out of space.'));
    await press('Save');
    expect(text('The phone is out of space.')).toBe(true);
    expect(field('Waist (cm)').props.value).toBe('84');
    const titles = answerAlerts('Cancel');
    await press('Cancel');
    expect(titles).toEqual(['Discard Changes?']);
    mockBeforeWrite = null;
    await press('Save');
    expect(await saved()).toHaveLength(1);
    expect(screen).toHavePathname('/body');
  });

  it('open over midnight, a new value goes to the new day and a changed one stays on its own', async () => {
    await sheet();
    await type('Waist (cm)', '84');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 23, 0, 0, 5)));
    await press('Save');
    expect(await values()).toEqual({ 'waist 2026-12-23': 84 });
    await act(async () => router.push('/measure'));
    await wait(50);
    await type('Waist (cm)', '83');
    await act(async () => jest.setSystemTime(new Date(2026, 11, 24, 0, 0, 5)));
    await wait(61_000);
    await press('Save');
    expect(await values()).toEqual({ 'waist 2026-12-23': 83 });
  });

  it.each(['2026-12-20', '2027-01-05', 'junk'])('opens on %s if that’s a day up to today', async (date) => {
    await start(`/measure?date=${date}`);
    expect(mockPicker.value.getDate()).toBe(date === '2026-12-20' ? 20 : 22);
  });

  it('with none shown, offers to choose some', async () => {
    await start('/measure', [], { visible: [] });
    await press('Choose Measurements');
    expect(screen).toHavePathname('/measurements-shown');
  });

  it('stacks the fields at large text', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
    await sheet();
    expect(field('Waist (cm)')).toHaveStyle({ textAlign: 'left' });
  });
});

describe('a measurement', () => {
  const HISTORY = [
    row('waist', '2024-01-10', 95),
    row('waist', '2026-03-01', 90),
    row('waist', '2026-10-20', 87),
    row('waist', '2026-12-01', 85),
    row('waist', TODAY, 84),
  ];
  const chart = () => screen.getByLabelText(/^Waist, /).props.accessibilityLabel as string;
  const range = async (name: string) => {
    await fireEvent.press(screen.getByRole('tab', { name }));
    await wait(50);
  };
  const deleteFirst = () => pickItem('Delete Measurement');

  it('has its value, change, tip, and entries by month', async () => {
    await start('/metric/waist', [HISTORY[0]!, ...HISTORY.slice(2)]);
    expect(screen.getByLabelText('Latest: 84.0 cm, Tue, Dec 22, −1.0 cm since Tue, Dec 1')).toBeTruthy();
    expect(text('Narrowest point, in the morning before eating.')).toBe(true);
    for (const month of ['December', 'October', 'January 2024']) {
      expect(screen.getByRole('header', { name: month })).toBeTruthy();
    }
    expect(screen.getByLabelText('Tue, Oct 20: 87.0 cm')).toBeTruthy();
  });

  it('charts 30 days, 90 days, a year or all of it', async () => {
    await start('/metric/waist', HISTORY);
    const first = () => within(screen.getByLabelText(/^Waist, /)).getAllByText(/^\w{3}, \w{3} \d+/)[1];
    expect(chart()).toBe('Waist, last 90 days. Tue, Dec 22: 84.0 cm');
    expect(first()).toHaveTextContent('Tue, Oct 20');
    await range('30 Days');
    expect(first()).toHaveTextContent('Tue, Dec 1');
    await range('Year');
    expect(chart()).toMatch(/^Waist, last year/);
    expect(first()).toHaveTextContent('Sun, Mar 1');
    await range('All');
    expect(chart()).toMatch(/^Waist, all/);
    expect(first()).toHaveTextContent('Wed, Jan 10, 2024');
  });

  it('says when the range has none', async () => {
    await start('/metric/waist', HISTORY.slice(0, 2));
    expect(text('No measurements in the last 90 days.')).toBe(true);
    await range('All');
    expect(chart()).toMatch(/^Waist, all/);
  });

  it('a swipe deletes the day’s with its duplicates, and Undo brings back the same rows', async () => {
    await start('/metric/waist', [
      ...HISTORY,
      row('waist', TODAY, 90, { id: 'older', created_at: `${TODAY}T05:00:00.000Z` }),
    ]);
    const before = await saved();
    await press('Delete measurement, Tue, Dec 22, 84.0 cm');
    expect((await values())[`waist ${TODAY}`]).toBeUndefined();
    expect(mockWrites).toBe(1);
    expect(screen.queryByLabelText(/^Tue, Dec 22: .* cm$/)).toBeNull();
    expect(text('Measurement deleted')).toBe(true);
    await press('Undo');
    const byId = (a: Row, b: Row) => a.id.localeCompare(b.id);
    expect((await saved()).sort(byId)).toEqual(before.sort(byId));
  });

  it('the menu and a screen reader delete too', async () => {
    await start('/metric/waist', HISTORY);
    await deleteFirst();
    await fireEvent(screen.getByLabelText('Tue, Dec 1: 85.0 cm'), 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    });
    await wait(50);
    expect(await saved()).toHaveLength(3);
    expect(text('2 measurements deleted')).toBe(true);
  });

  it('an entry’s menu edits its day', async () => {
    await start('/metric/waist', HISTORY.slice(0, 4));
    await pickItem('Edit Measurements');
    expect(screen).toHavePathname('/measure');
    expect(field('Waist (cm)').props.value).toBe('85');
  });

  it('pins and unpins, and the fourth pin says why not', async () => {
    await start('/metric/neck', [], {
      visible: ['neck', 'waist', 'hips', 'body_fat'],
      pinned: ['body_fat', 'waist', 'hips'],
    });
    await press('Pin');
    const why = 'Body Fat, Waist and Hips are pinned already, and 3 is the most. Unpin one first.';
    expect(text(why)).toBe(true);
    expect(await setting('body_metrics_pinned')).toEqual(['body_fat', 'waist', 'hips']);
    await act(async () => router.navigate('/metric/hips'));
    await press('Unpin');
    expect(await setting('body_metrics_pinned')).toEqual(['body_fat', 'waist']);
    expect(button('Pin')).toBeTruthy();
    await act(async () => router.back());
    await doublePress('Pin');
    expect(await setting('body_metrics_pinned')).toEqual(['body_fat', 'waist', 'neck']);
    expect(text(why)).toBe(false);
  });

  it('a hidden one can be shown again', async () => {
    await start('/metric/hips', [row('hips', TODAY, 99)]);
    expect(screen.queryByRole('button', { name: 'Pin' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Edit Measurements' })).toBeNull();
    await press('Show Measurement');
    expect(await setting('body_metrics_visible')).toContain('hips');
    expect(button('Pin')).toBeTruthy();
  });

  it('without entries offers to log one', async () => {
    await start('/metric/waist');
    expect(text('No measurements yet.')).toBe(true);
    await press('Log Measurements');
    expect(screen).toHavePathname('/measure');
  });

  it('a ratio says what it’s from, and has nothing to delete', async () => {
    await start('/metric/waist_to_hip', [row('waist', TODAY, 84), row('hips', TODAY, 100)], {
      visible: ['waist_to_hip', 'waist', 'hips'],
    });
    expect(screen.getByLabelText('Tue, Dec 22: 0.84')).toBeTruthy();
    expect(text('Waist ÷ hips, from days with both measured.')).toBe(true);
    expect(screen.queryByRole('menuitem', { name: 'Delete Measurement' })).toBeNull();
    await doublePress('Waist: 84.0 cm');
    expect(screen).toHavePathname('/metric/waist');
    await act(async () => router.back());
    expect(screen).toHavePathname('/metric/waist_to_hip');
  });

  it('Waist-to-Height without a height links to Profile', async () => {
    // Or setup would open in front of this.
    await skipSetup(data, ACCOUNT);
    await start('/metric/waist_to_height', [row('waist', TODAY, 84)], {
      profile: null,
      goal: null,
      program: null,
      targets: null,
    });
    expect(text('Add your height in Profile to see this.')).toBe(true);
    await press('Height: Not Set');
    expect(screen).toHavePathname('/profile');
  });

  it('Waist-to-Height with one shows it', async () => {
    await start('/metric/waist_to_height', [row('waist', TODAY, 89)]);
    expect(screen.getByLabelText('Tue, Dec 22: 0.50')).toBeTruthy();
    expect(button('Height: 178 cm')).toBeTruthy();
  });

  it('one this version doesn’t know says so', async () => {
    await start('/metric/tail');
    expect(text('This version of the app doesn’t have this measurement.')).toBe(true);
  });

  it('renders only the rows near the screen, of three years', async () => {
    await start(
      '/metric/waist',
      Array.from({ length: 1000 }, (_, i) => row('waist', addDays(TODAY, -i), 80 + (i % 7))),
    );
    expect(screen.getAllByTestId('grouped-row').length).toBeLessThan(100);
  });
});

describe('Measurements Shown', () => {
  const toggle = async (name: string, on: boolean) => {
    await fireEvent(screen.getByLabelText(name), 'valueChange', on);
    await wait(50);
  };

  it('has a switch for each, by group, and hiding a pinned one unpins it', async () => {
    await start('/measurements-shown');
    expect(screen.getAllByRole('switch')).toHaveLength(18);
    expect(screen.getByRole('header', { name: 'Ratios' })).toBeTruthy();
    expect(field('Waist').props).toMatchObject({ value: true, accessibilityHint: 'Pinned' });
    expect(field('Hips').props.value).toBe(false);
    await toggle('Hips', true);
    await toggle('Waist', false);
    expect(await setting('body_metrics_visible')).toEqual(['body_fat', 'hips']);
    expect(await setting('body_metrics_pinned')).toEqual(['body_fat']);
    expect(field('Waist').props.accessibilityHint).toBeUndefined();
  });

  it('says why a change couldn’t be saved, by the switch’s group', async () => {
    await start('/measurements-shown', [], { synced: false });
    await toggle('Left Thigh', true);
    expect(text(/^Your account is still syncing to this phone/)).toBe(true);
    expect(field('Left Thigh').props.value).toBe(false);
  });
});
