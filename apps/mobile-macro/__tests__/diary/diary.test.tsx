import type * as NativeUi from '@macrotracker/native-ui';
import type { HeaderAction, TabSpec } from '@macrotracker/native-ui';
import { type LocalWrite, SqliteStore, type SyncDb } from '@macrotracker/mobile-core/sync';
import type { SyncRow, SyncTable } from '@macrotracker/shared';
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import {
  AccessibilityInfo,
  Alert,
  Dimensions,
  type Pressable as PressableType,
  ScrollView,
} from 'react-native';
import { readPref } from '../../src/prefs/prefs';
import { macroDomain } from '../../src/sync/domain';
import { ACCOUNT, openDb, startSignedIn } from '../../test/app';
import { sampleRow } from '../../test/rows';

/*
 * The Diary, Diary Hours and the Dashboard as a person uses them: the real
 * `app` directory and data layer over a database in memory, with no server.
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

let mockTabs: readonly TabSpec[] = [];
jest.mock('@macrotracker/native-ui', () => {
  const real = jest.requireActual<typeof NativeUi>('@macrotracker/native-ui');
  const { Pressable } = jest.requireActual<{ Pressable: typeof PressableType }>('react-native');
  const items = (a: HeaderAction) =>
    a.menu
      ? a.menu.map((i) => (
          <Pressable
            key={i.key}
            accessibilityRole="menuitem"
            accessibilityLabel={i.title}
            disabled={i.disabled}
            onPress={i.onPress}
          />
        ))
      : [<Pressable key={a.label} accessibilityLabel={a.label} onPress={a.onPress} />];
  return {
    ...real,
    // The system's toolbar draws its own buttons, out of a test's reach.
    HeaderActions: ({ actions }: { actions: readonly HeaderAction[] }) => <>{actions.flatMap(items)}</>,
    AppTabs: (p: Parameters<typeof real.AppTabs>[0]) => {
      mockTabs = p.tabs;
      return real.AppTabs(p);
    },
  };
});

let mockPick: { value: Date; pick: (to: Date) => void };
jest.mock('@expo/ui/community/datetime-picker', () => ({
  __esModule: true,
  default: (p: { value: Date; onValueChange: (e: unknown, d: Date) => void }) => {
    mockPick = { value: p.value, pick: (to) => p.onValueChange({}, to) };
    return null;
  },
}));

const TODAY = '2026-12-22';
/** Where the app itself scrolled the page and the week strip to. */
let pageTo: number[];
let stripTo: number | null;
let store: SqliteStore<SyncTable>;

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 16, 20) });
  global.fetch = jest.fn(() => Promise.reject(new TypeError('offline')));
  startSignedIn(true);
  const db = await openDb();
  store = new SqliteStore(db as SyncDb, macroDomain, { uuid: () => crypto.randomUUID() });
  await store.reset();
  db.run('delete from prefs');
  pageTo = [];
  stripTo = null;
  jest
    .spyOn(
      ScrollView.prototype as unknown as { scrollTo: (o: { x?: number; y?: number }) => void },
      'scrollTo',
    )
    .mockImplementation(({ x, y }) => {
      if (y !== undefined) pageTo.push(y);
      else if (x !== undefined) stripTo = x;
    });
});
afterEach(() => jest.restoreAllMocks());

const save = (...writes: LocalWrite<SyncTable>[]) => store.write(writes, { accountId: ACCOUNT });
const row = (table: SyncTable, over: Record<string, unknown>): LocalWrite<SyncTable> => ({
  table,
  op: 'upsert',
  row: sampleRow(table, over),
});
const YOGURT = row('foods', { id: 'f1', name: 'Greek Yogurt' });
const entry = (id: string, time: string | null, over: Record<string, unknown> = {}) =>
  row('log_entries', {
    id,
    local_date: TODAY,
    logged_time: time,
    serving_label: 'g',
    serving_amount: 200,
    kcal: 146,
    protein_g: 20,
    carb_g: 8,
    fat_g: 4,
    ...over,
  });
const TARGETS = row('targets', { kcal: 2350, protein_g: 165, carb_g: 247, fat_g: 78 });
const logged = async () => (await store.rows('log_entries')) as SyncRow<'log_entries'>[];

const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const open = async (url: string) => {
  await renderRouter('./app', { initialUrl: url });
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
/** The phone reports back where the strip was scrolled to, and the week there is drawn. */
const stripArrives = async () => {
  if (stripTo === null) throw new Error('The strip wasn’t moved.');
  const nativeEvent = {
    contentOffset: { x: stripTo, y: 0 },
    contentSize: { width: 1e6, height: 60 },
    layoutMeasurement: { width: 390, height: 60 },
  };
  stripTo = null;
  const strip = screen.getByTestId('week-strip');
  await fireEvent(strip, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 60 } } });
  await fireEvent(strip, 'contentSizeChange', nativeEvent.contentSize.width, 60);
  await fireEvent.scroll(strip, { nativeEvent });
  await fireEvent(strip, 'momentumScrollEnd', { nativeEvent });
  await wait(100);
};
const diary = () => within(screen.getByTestId('diary'));
const hours = () =>
  diary()
    .getAllByTestId(/^hour-/)
    .map((h) => h.props.accessibilityLabel as string);
// There at run time, missing from its types.
const at = () => (screen as unknown as { getPathnameWithParams: () => string }).getPathnameWithParams();
const openEntry = async (id: string) => {
  await fireEvent(screen.getByTestId(`entry-${id}`), 'accessibilityTap');
  await wait(50);
};

describe('the day', () => {
  it('shows what’s left, the macros, and every hour with its foods', async () => {
    await save(
      YOGURT,
      TARGETS,
      entry('e1', '08:10'),
      entry('e2', '08:15', { kcal: 46.4 }),
      entry('e3', '16:30', { food_id: null, serving_label: null, serving_amount: null, kcal: 120 }),
    );
    await open('/diary');
    expect(diary().getByLabelText('2,038 kcal left, 312 of 2,350')).toBeTruthy();
    expect(diary().getByLabelText('Protein: 60 of 165 g')).toBeTruthy();
    expect(diary().getByLabelText('Carbs: 24 of 247 g')).toBeTruthy();
    expect(diary().getByLabelText('Fat: 12 of 78 g')).toBeTruthy();
    expect(hours()).toHaveLength(16);
    expect(hours()[0]).toBe('7 AM');
    expect(hours()[1]).toBe('8 AM, 192 kcal');
    expect(hours()[9]).toBe('4 PM, now, 120 kcal');
    expect(hours()[15]).toBe('10 PM');
    expect(screen.getByTestId('now')).toBeTruthy();
    expect(screen.getByTestId('entry-e1').props.accessibilityLabel).toBe(
      'Greek Yogurt, 200 g, 8:10 AM, 146 kcal',
    );
    expect(diary().getByText('200 g · 8:10')).toBeTruthy();
    expect(screen.getByTestId('entry-e3').props.accessibilityLabel).toBe('Quick Add, 4:30 PM, 120 kcal');
    expect(diary().queryByText('Set Up Targets')).toBeNull();
  });

  it('stretches for food at 03:10 and at 23:50, and no further', async () => {
    await save(YOGURT, entry('early', '03:10'), entry('late', '23:50'));
    await open('/diary');
    expect(hours()).toHaveLength(21);
    expect(hours()[0]).toBe('3 AM, 146 kcal');
    expect(hours().at(-1)).toBe('11 PM, 146 kcal');
  });

  it('keeps the name of a hidden food and the numbers of a missing one', async () => {
    await save(
      row('foods', { id: 'f1', name: 'Greek Yogurt', archived: 1 }),
      entry('hidden', '08:10'),
      entry('missing', '09:00', { food_id: 'gone', serving_label: null, serving_amount: null }),
    );
    await open('/diary');
    expect(screen.getByTestId('entry-hidden').props.accessibilityLabel).toContain('Greek Yogurt, 200 g');
    expect(screen.getByTestId('entry-missing').props.accessibilityLabel).toBe(
      'Unknown Food, 9:00 AM, 146 kcal',
    );
    expect(diary().getByLabelText(/^292 kcal eaten/)).toBeTruthy();
    await openEntry('missing');
    expect(at()).toBe('/amount?entry=missing');
  });

  it('puts food without a time where it was logged that day, else at its meal', async () => {
    await save(
      YOGURT,
      entry('same-day', null, { created_at: new Date(2026, 11, 22, 10, 5).toISOString() }),
      entry('later', null, { meal: 'dinner', created_at: new Date(2026, 11, 25, 10, 5).toISOString() }),
    );
    await open('/diary');
    expect(screen.getByTestId('entry-same-day').props.accessibilityLabel).toContain('10:05 AM');
    expect(screen.getByTestId('entry-later').props.accessibilityLabel).toContain('7:00 PM');
  });

  it('holds 60 entries', async () => {
    await save(
      YOGURT,
      ...Array.from({ length: 60 }, (_, i) =>
        entry(`e${i}`, `${String(7 + (i % 15)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`),
      ),
    );
    await open('/diary');
    expect(diary().getAllByTestId(/^entry-/)).toHaveLength(60);
    expect(diary().getByLabelText('8,760 kcal eaten')).toBeTruthy();
  });

  it('without targets says what was eaten, and leads to Strategy', async () => {
    await open('/diary');
    expect(diary().getByLabelText('0 kcal eaten')).toBeTruthy();
    expect(diary().getByLabelText('Protein: 0 g')).toBeTruthy();
    expect(hours()).toHaveLength(16);
    await fireEvent.press(diary().getByLabelText(/^Set Up Targets/));
    await wait(50);
    expect(screen).toHavePathname('/strategy');
  });

  it('a day from before the first targets doesn’t ask to set them up', async () => {
    await save(TARGETS); // from December 1
    await open('/diary');
    await act(async () => router.navigate('/diary-date'));
    await act(async () => mockPick.pick(new Date(2026, 10, 24, 0, 30)));
    await press('Done');
    await wait(50);
    expect(diary().getByLabelText('0 kcal eaten')).toBeTruthy();
    expect(diary().queryByLabelText(/^Set Up Targets/)).toBeNull();
  });

  it('counts in kJ for an account that does', async () => {
    await save(YOGURT, row('user_profile', { unit_energy: 'kj' }), entry('e1', '08:10', { kcal: 100 }));
    await open('/diary');
    expect(diary().getByLabelText('418 kJ eaten')).toBeTruthy();
    expect(hours()[1]).toBe('8 AM, 418 kJ');
  });

  it('puts things under each other at the largest text size', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3.1 } });
    await save(YOGURT, TARGETS, entry('e1', '08:10'));
    await open('/diary');
    const box = diary().getByText('Greek Yogurt').parent!.parent!;
    expect(box).toHaveStyle({ flexDirection: 'column', marginLeft: 16 });
    expect(diary().getByText('Greek Yogurt').props.numberOfLines).toBeUndefined();
  });
});

describe('going places', () => {
  it('the + of an hour logs at that hour, on the day shown', async () => {
    await open('/diary');
    await press('Add food at 8 AM');
    // Today by its date, so 8 AM stays on this day past midnight.
    expect(at()).toBe('/log-food?date=2026-12-22&time=08%3A00');
    await act(async () => router.back());
    await press(/^Mon, Dec 21,/);
    await press('Add food at 9 PM');
    expect(at()).toBe('/log-food?date=2026-12-21&time=21%3A00');
  });

  it('a food opens its amount, and a quick add its numbers', async () => {
    await save(YOGURT, entry('e1', '08:10'), entry('q1', '09:00', { food_id: null }));
    await open('/diary');
    await openEntry('e1');
    expect(at()).toBe('/amount?entry=e1');
    await act(async () => router.back());
    await openEntry('q1');
    expect(at()).toBe('/quick-add?entry=q1');
  });

  it('another tab returns it to today; Log Food, Amount and a sheet don’t', async () => {
    await save(YOGURT, entry('e1', '08:10', { local_date: '2026-12-21' }));
    await open('/diary');
    await press(/^Mon, Dec 21,/);
    const still = () => expect(screen.getByTestId('entry-e1')).toBeTruthy();
    still();
    await press('Add food at 8 AM');
    await act(async () => router.back());
    still();
    await openEntry('e1');
    await act(async () => router.back());
    still();
    await fireEvent.press(diary().getByLabelText(/^Diary Hours/));
    await wait(50);
    expect(screen).toHavePathname('/diary-hours');
    await press('Close');
    expect(screen).toHavePathname('/diary');
    still();
    await act(async () => router.navigate('/body'));
    await act(async () => router.navigate('/diary'));
    await wait(50);
    expect(screen.queryByTestId('entry-e1')).toBeNull();
    expect(screen.getByTestId(`day-${TODAY}`).props.accessibilityState).toEqual({ selected: true });
  });
});

describe('the week', () => {
  const swipe = async (x: number) => {
    await fireEvent(screen.getByTestId('week-strip'), 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { x, y: 0 } },
    });
    await wait(50);
  };
  // Weeks are numbered from Monday, January 4, 2010.
  const page = (monday: string) => ((Date.parse(monday) - Date.parse('2010-01-04')) / (7 * 86_400_000)) * 390;

  it('fills each day’s ring toward its target and says so', async () => {
    await save(
      YOGURT,
      TARGETS,
      entry('e1', '08:00', { local_date: '2026-12-21', kcal: 2585 }),
      entry('e2', '08:00', { kcal: 1175 }),
    );
    await open('/diary');
    expect(screen.getByLabelText('Mon, Dec 21, 2,585 kcal, 110% of the target')).toBeTruthy();
    expect(screen.getByLabelText('Tue, Dec 22, today, 1,175 kcal, 50% of the target')).toBeTruthy();
    expect(screen.getByLabelText('Wed, Dec 23, nothing logged')).toBeTruthy();
    const dash = (d: string) => screen.getByTestId(`ring-${d}`).props.strokeDasharray as number[];
    expect(dash('2026-12-21')[0]).toBeCloseTo(dash('2026-12-21')[1]!);
    expect(dash(TODAY)[0]! * 2).toBeCloseTo(dash(TODAY)[1]!);
    expect(screen.queryByTestId('ring-2026-12-23')).toBeNull();
  });

  it('swiping goes to the same weekday of another week, once it stops', async () => {
    await save(YOGURT, entry('old', '08:00', { local_date: '2026-12-15' }));
    await open('/diary');
    await swipe(page('2026-12-14') + 100);
    expect(screen.queryByTestId('entry-old')).toBeNull();
    await swipe(page('2026-12-14'));
    expect(screen.getByTestId('entry-old')).toBeTruthy();
    expect(screen.queryByTestId('now')).toBeNull();
    await swipe(page('2026-12-21'));
    expect(screen.getByTestId('now')).toBeTruthy();
  });

  it('the date menu goes a week back and forth, to today, and to any day', async () => {
    await save(YOGURT, entry('old', '08:00', { local_date: '2024-02-29' }));
    await open('/diary');
    expect(screen.getByRole('menuitem', { name: 'Today' })).toBeDisabled();
    await choose('Previous Week');
    await stripArrives();
    expect(screen.getByTestId('day-2026-12-15').props.accessibilityState).toEqual({ selected: true });
    await choose('Next Week');
    await stripArrives();
    expect(screen.getByRole('menuitem', { name: 'Today' })).toBeDisabled();
    await choose('Choose a Date…');
    expect(screen).toHavePathname('/diary-date');
    expect(mockPick.value).toEqual(new Date(2026, 11, 22, 12));
    // Turning the month wheel reports days on the way: the calendar stays, and so does the Diary.
    await act(async () => mockPick.pick(new Date(2024, 11, 22, 12)));
    await act(async () => mockPick.pick(new Date(2024, 1, 22, 12)));
    expect(screen).toHavePathname('/diary-date');
    expect(mockPick.value).toEqual(new Date(2024, 1, 22, 12));
    await act(async () => mockPick.pick(new Date(2024, 1, 29, 23, 59)));
    await press('Done');
    expect(screen).toHavePathname('/diary');
    expect(screen.getByTestId('entry-old')).toBeTruthy();
    await stripArrives();
    expect(screen.getByTestId('day-2024-02-29').props.accessibilityState).toEqual({ selected: true });
    await choose('Today');
    expect(screen.getByTestId('now')).toBeTruthy();
  });

  it('a link to the calendar has the Diary under it, and Cancel changes nothing', async () => {
    await open('/diary-date');
    await act(async () => mockPick.pick(new Date(2024, 1, 29, 12)));
    await press('Cancel');
    expect(screen).toHavePathname('/diary');
    expect(screen.getByTestId(`day-${TODAY}`).props.accessibilityState).toEqual({ selected: true });
  });
});

describe('deleting', () => {
  const swipedDelete = async (name: string) => {
    await fireEvent.press(screen.getByLabelText(`Delete ${name}`, { includeHiddenElements: true }));
    await wait(50);
  };

  it('Undo brings back exactly what was there', async () => {
    await save(YOGURT, entry('e1', '08:10'));
    const before = await logged();
    await open('/diary');
    await swipedDelete('Greek Yogurt');
    expect(await logged()).toHaveLength(0);
    expect(hours()[1]).toBe('8 AM');
    expect(screen.getByText('Greek Yogurt deleted')).toBeTruthy();
    await press('Undo');
    expect(await logged()).toEqual(before);
    expect(screen.queryByText('Greek Yogurt deleted')).toBeNull();
    expect(screen.getByTestId('entry-e1')).toBeTruthy();
  });

  it('Undo covers all that was deleted in a row, and goes away after a few seconds', async () => {
    await save(YOGURT, row('foods', { id: 'f2', name: 'Apple' }), entry('e1', '08:10'));
    await save(entry('e2', '09:00', { food_id: 'f2' }));
    await open('/diary');
    await swipedDelete('Greek Yogurt');
    await wait(4000);
    await fireEvent(screen.getByTestId('entry-e2'), 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    });
    await wait(4000);
    expect(screen.getByText('2 foods deleted')).toBeTruthy();
    await press('Undo');
    expect(await logged()).toHaveLength(2);
    await swipedDelete('Apple');
    await wait(6100);
    expect(screen.queryByLabelText('Undo')).toBeNull();
    expect(await logged()).toHaveLength(1);
  });

  it('Undo stays for a screen reader, which is told what happened', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await save(YOGURT, entry('e1', '08:10'));
    await open('/diary');
    await swipedDelete('Greek Yogurt');
    expect(say).toHaveBeenCalledWith('Greek Yogurt deleted');
    await wait(60_000);
    expect(screen.getByLabelText('Undo')).toBeTruthy();
  });

  it('keeps offering Undo when that couldn’t be saved', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await save(YOGURT, entry('e1', '08:10'));
    await open('/diary');
    await swipedDelete('Greek Yogurt');
    jest.spyOn(SqliteStore.prototype, 'write').mockRejectedValueOnce(new Error('The phone is full.'));
    await press('Undo');
    expect(alert).toHaveBeenCalledWith('Couldn’t Undo', 'The phone is full.');
    await press('Undo');
    expect(await logged()).toHaveLength(1);
  });

  it('says so when it couldn’t be saved, and the food stays', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await save(YOGURT, entry('e1', '08:10'));
    await open('/diary');
    jest.spyOn(SqliteStore.prototype, 'write').mockRejectedValueOnce(new Error('The phone is full.'));
    await swipedDelete('Greek Yogurt');
    expect(alert).toHaveBeenCalledWith('Couldn’t Delete', 'The phone is full.');
    expect(screen.getByTestId('entry-e1')).toBeTruthy();
    expect(screen.queryByLabelText('Undo')).toBeNull();
  });
});

it('another account’s diary isn’t shown', async () => {
  await store.write([YOGURT, entry('e1', '08:10')], { accountId: '00000000-0000-4000-8000-000000000002' });
  await open('/diary');
  expect(screen.queryByTestId('diary')).toBeNull();
  expect(screen.getAllByText(/another account’s diary/).length).toBeGreaterThan(0);
  expect(screen.queryByTestId('calories')).toBeNull(); // nor on the Dashboard
});

describe('the clock', () => {
  it('at midnight today becomes the new day, and food is logged to it', async () => {
    jest.setSystemTime(new Date(2026, 11, 22, 23, 58));
    await save(YOGURT, entry('e1', '08:10'));
    await open('/diary');
    expect(screen.getByTestId('entry-e1')).toBeTruthy();
    await wait(125_000);
    expect(screen.queryByTestId('entry-e1')).toBeNull();
    expect(screen.getByLabelText(/^Wed, Dec 23, today/).props.accessibilityState).toEqual({ selected: true });
    await press('Add food at 8 AM');
    expect(at()).toBe('/log-food?date=2026-12-23&time=08%3A00');
  });

  it('at midnight on a Sunday the strip moves to the new week', async () => {
    jest.setSystemTime(new Date(2026, 11, 27, 23, 59));
    await open('/diary');
    await wait(61_000);
    await stripArrives();
    expect(screen.getByLabelText(/^Mon, Dec 28, today/)).toBeTruthy();
  });

  it('a day picked from the past stays past midnight', async () => {
    jest.setSystemTime(new Date(2026, 11, 22, 23, 58));
    await open('/diary');
    await press(/^Mon, Dec 21,/);
    await wait(125_000);
    expect(screen.getByTestId('day-2026-12-21').props.accessibilityState).toEqual({ selected: true });
  });

  it('marks the current hour outside Diary Hours too, on today only', async () => {
    jest.setSystemTime(new Date(2026, 11, 22, 23, 10));
    await open('/diary');
    expect(hours().at(-1)).toBe('11 PM, now');
    expect(screen.getByTestId('now')).toBeTruthy();
    await press(/^Mon, Dec 21,/);
    expect(hours().at(-1)).toBe('10 PM');
  });

  it('marks the next hour as it comes', async () => {
    jest.setSystemTime(new Date(2026, 11, 22, 16, 59, 30));
    await open('/diary');
    expect(hours()).toContain('4 PM, now');
    await wait(31_000);
    expect(hours()).toContain('5 PM, now');
    expect(hours()).toContain('4 PM');
  });

  it('a past week is the same after the time zone changed', async () => {
    await save(
      YOGURT,
      entry('timed', '08:10', { local_date: '2026-12-15' }),
      entry('untimed', null, {
        local_date: '2026-12-15',
        meal: 'dinner',
        created_at: new Date(2026, 11, 15, 20, 30).toISOString(),
      }),
    );
    await open('/diary');
    await choose('Previous Week');
    await stripArrives();
    expect(screen.getByTestId('entry-untimed').props.accessibilityLabel).toContain('8:30 PM');
    await flyEast(9); // it's 1:20 AM on the 23rd there
    await wait(60_100);
    expect(screen.getByTestId('day-2026-12-15').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('entry-timed').props.accessibilityLabel).toContain('8:10 AM');
    // Made on another day by this clock, so its meal says when.
    await choose('Previous Week');
    await choose('Next Week');
    expect(screen.getByTestId('entry-untimed').props.accessibilityLabel).toContain('7:00 PM');
    await choose('Today');
    await stripArrives();
    expect(screen.getByLabelText(/^Wed, Dec 23, today/).props.accessibilityState).toEqual({ selected: true });
  });
});

/** Jest can't change the process's time zone, so the local fields are read further east. */
async function flyEast(h: number) {
  const moved = (name: 'getFullYear' | 'getMonth' | 'getDate' | 'getHours') => {
    const real = Date.prototype[name];
    jest.spyOn(Date.prototype, name).mockImplementation(function (this: Date) {
      return real.call(new Date(this.getTime() + h * 3_600_000));
    });
  };
  moved('getFullYear');
  moved('getMonth');
  moved('getDate');
  moved('getHours');
}

describe('the current hour', () => {
  const layout = (y: number, height: number) => ({
    nativeEvent: { layout: { x: 0, y, width: 390, height } },
  });
  /** A phone's screen: the card of hours begins at 300, each hour is 60 high. */
  const layOut = async () => {
    await fireEvent(screen.getByTestId('diary'), 'layout', layout(0, 844));
    await fireEvent(screen.getByTestId('hours'), 'layout', layout(300, 800));
    for (const h of diary().getAllByTestId(/^hour-/)) {
      const hour = Number((h.props.testID as string).slice(5));
      await fireEvent(screen.getByTestId(`row-${hour}`), 'layout', layout((hour - 7) * 60, 60));
    }
  };

  it('comes into view on opening today, until the person pageTo', async () => {
    await open('/diary');
    await layOut();
    // 4 PM is at 840, under the tab bar.
    expect(pageTo).toEqual([840 - 844 * 0.4]);
    await wait(3 * 3_600_000 + 60_000);
    await layOut();
    expect(pageTo).toHaveLength(1); // 7 PM still shows
    await wait(3 * 3_600_000);
    expect(pageTo).toHaveLength(2);
    await fireEvent(screen.getByTestId('diary'), 'scrollBeginDrag');
    await fireEvent.scroll(screen.getByTestId('diary'), { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    await layOut();
    expect(pageTo).toHaveLength(2);
    // Another tab and back is opening it again; Log Food and back isn't.
    await act(async () => router.navigate('/log-food'));
    await act(async () => router.back());
    expect(pageTo).toHaveLength(2);
    await act(async () => router.navigate('/body'));
    await act(async () => router.navigate('/diary'));
    expect(pageTo).toHaveLength(3);
  });

  it('stays where it is when that already shows it', async () => {
    jest.setSystemTime(new Date(2026, 11, 22, 8, 0));
    await open('/diary');
    await layOut();
    expect(pageTo).toEqual([]);
  });

  it('picking days in the strip doesn’t move the page, and Today in the menu does', async () => {
    await open('/diary');
    await press(/^Mon, Dec 21,/);
    await layOut();
    await press(/^Tue, Dec 22,/);
    await layOut();
    expect(pageTo).toEqual([]);
    await press(/^Mon, Dec 21,/);
    await choose('Today');
    await layOut();
    expect(pageTo).toHaveLength(1);
  });
});

describe('Diary Hours', () => {
  const pick = async (id: string, name: string) => {
    // The menu's stand-in puts its items beside the row.
    const box = screen.getByTestId(id).parent!;
    await fireEvent.press(within(box).getByRole('menuitem', { name }));
    await wait(50);
  };
  const offered = (id: string) =>
    within(screen.getByTestId(id).parent!)
      .getAllByRole('menuitem')
      .map((i) => i.props.accessibilityLabel as string);

  it('changes the first and last hour, kept on the phone', async () => {
    await open('/diary');
    await fireEvent.press(diary().getByLabelText('Diary Hours: 7 AM – 10 PM'));
    await wait(50);
    await pick('first-hour', '5 AM');
    await pick('last-hour', '11 PM');
    expect(readPref((await openDb()) as SyncDb, 'diary_hours')).toEqual({ from: 5, to: 23 });
    await press('Close');
    expect(diary().getByLabelText('Diary Hours: 5 AM – 11 PM')).toBeTruthy();
    expect(hours()).toHaveLength(19);
  });

  it('only offers a last hour after the first', async () => {
    await open('/diary-hours');
    expect(offered('first-hour').at(-1)).toBe('9 PM');
    expect(offered('last-hour')[0]).toBe('8 AM');
    await pick('last-hour', '8 AM');
    expect(offered('first-hour')).toEqual(['12 AM', '1 AM', '2 AM', '3 AM', '4 AM', '5 AM', '6 AM', '7 AM']);
  });

  it('from Settings it goes back to Settings', async () => {
    await open('/settings');
    await act(async () => router.push('/diary-hours'));
    expect(screen).toHavePathname('/diary-hours');
    await act(async () => router.back());
    expect(screen).toHavePathname('/settings');
  });
});

describe('the Dashboard', () => {
  const calories = () => screen.getAllByTestId('calories')[0]!;

  it('switches between left and eaten, and says which', async () => {
    await save(YOGURT, TARGETS, entry('e1', '08:10', { kcal: 1047 }));
    await open('/');
    expect(calories().props.accessibilityLabel).toBe('1,303 kcal left, 1,047 of 2,350');
    await fireEvent.press(calories());
    expect(calories().props.accessibilityLabel).toBe('1,047 kcal eaten, 1,303 left');
    await fireEvent.press(calories());
    expect(calories().props.accessibilityLabel).toBe('1,303 kcal left, 1,047 of 2,350');
  });

  it('opens Log Food and the Diary', async () => {
    await save(YOGURT, TARGETS, entry('e1', '08:10'));
    await open('/');
    await press('Log Food');
    expect(at()).toBe('/log-food');
    await act(async () => router.back());
    await press('Diary: 1 food');
    expect(screen).toHavePathname('/diary');
  });

  it('without targets shows what was eaten, and leads to Strategy', async () => {
    await open('/');
    expect(calories().props.accessibilityLabel).toBe('0 kcal eaten');
    expect(screen.getByLabelText('Diary: Nothing logged')).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText(/^Set Up Targets/)[0]!);
    await wait(50);
    expect(screen).toHavePathname('/strategy');
  });
});

it('the search button logs to the day the Diary shows', async () => {
  await open('/diary');
  await press(/^Mon, Dec 21,/);
  await act(async () => mockTabs.find((t) => t.name === 'log')!.onPress!());
  expect(at()).toBe('/log-food?date=2026-12-21');
});
