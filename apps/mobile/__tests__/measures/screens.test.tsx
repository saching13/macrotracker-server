import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert, Dimensions, ScrollView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { EntriesScreen } from '../../src/measures/ui/entries-screen';
import { MeasureEditScreen } from '../../src/measures/ui/measure-edit';
import { MeasuresScreen } from '../../src/measures/ui/measures-screen';
import { NO_SOURCES } from '../../src/stats/data';
import { StatsSourcesProvider } from '../../src/stats/use-stats';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import type { BodyMeasurementRow } from '../../src/workout/types';
import { ManualClock } from '../../test/timers';
import { libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* Measurements on a real local database; the navigator is a stub. Today is Tuesday 2026-12-01. */

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockDirty = false;
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useIsFocused: () => true,
  usePreventRemove: (on: boolean) => {
    mockDirty = on;
  },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));
let mockLive: LiveWorkout | null = null;
const mockNoStore = () => () => undefined;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  return {
    useLiveWorkout: () => {
      const live = mockLive;
      const snap = useSyncExternalStore(live?.subscribe ?? mockNoStore, live?.getSnapshot ?? (() => null));
      return { live, snap };
    },
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: ReactNode) => <SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>;
const show = (ui: ReactNode) => render(wrap(ui));
const TUE = '2026-12-01';

const EMPTY: Omit<BodyMeasurementRow, 'id' | 'date'> = {
  bf_percent: null,
  lean_mass_kg: null,
  neck_cm: null,
  shoulder_cm: null,
  chest_cm: null,
  left_bicep_cm: null,
  right_bicep_cm: null,
  left_forearm_cm: null,
  right_forearm_cm: null,
  abdomen_cm: null,
  waist_cm: null,
  hips_cm: null,
  left_thigh_cm: null,
  right_thigh_cm: null,
  left_calf_cm: null,
  right_calf_cm: null,
};
const row = (id: string, date: string, over: Partial<BodyMeasurementRow>): LocalWrite => ({
  table: 'fit_body_measurements',
  op: 'upsert',
  row: { ...EMPTY, id, date, ...over },
});
const gone = (id: string): LocalWrite => ({ table: 'fit_body_measurements', op: 'delete', id });
const settings = (over: object): LocalWrite => ({
  table: 'fit_settings',
  op: 'upsert',
  row: {
    ...(libraryAndRoutine().find((w) => w.table === 'fit_settings') as { row: object }).row,
    ...over,
  },
});

let p: WorkoutPhone;
let alert: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;
const seed = async (...rows: LocalWrite[]) => {
  await p.seed(rows);
  await p.live.load();
};
/** A change from another phone, arriving while a screen is open. */
const synced = (...rows: LocalWrite[]) => act(() => seed(...rows));
const answer = (text: string) =>
  act(async () => alert.mock.calls.at(-1)![2]!.find((b) => b.text === text)!.onPress!());
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const measurements = () => p.live.getSnapshot().measurements;

beforeEach(async () => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockDirty = false;
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(`${TUE}T12:00:00`));
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  p = await workoutPhone(new ManualClock(), { localDate: TUE });
  await seed(...libraryAndRoutine());
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

describe('Measurements', () => {
  it('charts the first measurement with values, and another from the menu', async () => {
    await seed(
      row('a', '2026-11-10', { waist_cm: 82 }),
      row('b', '2026-11-30', { waist_cm: 81, bf_percent: 17 }),
    );
    await show(<MeasuresScreen />);
    expect(screen.getByLabelText('Latest Body Fat: 17%, Mon, Nov 30')).toBeTruthy();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Waist' }));
    expect(screen.getByLabelText('Latest Waist: 81 cm, Mon, Nov 30')).toBeTruthy();
    expect(screen.getByLabelText('Waist chart: 2 measurements in range')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: '1M' }));
    expect(screen.getByRole('tab', { name: '1M' }).props.accessibilityState).toEqual({ selected: true });
  });

  it('lists every measurement with its latest value; tapping one charts it and scrolls up to it', async () => {
    await seed(row('a', '2026-11-30', { waist_cm: 81 }), row('ahead', '2026-12-05', { waist_cm: 79 }));
    await show(<MeasuresScreen />);
    expect(screen.getByRole('button', { name: 'Waist: 81 cm' })).toBeSelected();
    expect(screen.getByRole('button', { name: 'Weight: None' })).toBeTruthy();
    const page = screen.getByTestId('measures-page');
    // At the top, under the navigation bar, iOS counts from a negative offset.
    await fireEvent(page, 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: -100 } } });
    await fireEvent(page, 'scrollBeginDrag', { nativeEvent: { contentOffset: { x: 0, y: 300 } } });
    const scrollTo = jest.spyOn(ScrollView.prototype as { scrollTo: () => void }, 'scrollTo');
    await press('Neck: None');
    expect(screen.getByText('No neck measurements yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Neck: None' })).toBeSelected();
    expect(scrollTo).toHaveBeenCalledWith({ y: -100, animated: true });
  });

  it('opens the form and all entries', async () => {
    await show(<MeasuresScreen />);
    await press('Add Entry');
    expect(mockPush).toHaveBeenLastCalledWith('/measures/edit');
    await press('All Entries: 0');
    expect(mockPush).toHaveBeenLastCalledWith('/measures/entries');
  });

  it('says where body weight is logged, and shows it with the goal band once it’s here', async () => {
    await seed(settings({ goal_weight_min_kg: 75, goal_weight_max_kg: 78 }));
    const view = await show(<MeasuresScreen />);
    await press('Weight: None');
    expect(screen.getByText(/Body weight is logged in MacroTracker/)).toBeTruthy();
    const sources = { ...NO_SOURCES, bodyWeights: [{ date: '2026-11-28', weight_kg: 79 }] };
    await view.rerender(
      wrap(
        <StatsSourcesProvider sources={sources}>
          <MeasuresScreen />
        </StatsSourcesProvider>,
      ),
    );
    await press('Weight: 79 kg');
    expect(screen.getByLabelText('Weight chart: 1 measurement in range, goal range shown')).toBeTruthy();
    expect(screen.getByText('The band is your goal range.')).toBeTruthy();
  });

  it('with the body module off says so and where to turn it on', async () => {
    await seed(settings({ modules: { body: false } }), row('a', TUE, { waist_cm: 81 }));
    await show(<MeasuresScreen />);
    expect(screen.getByText('Measurements are off.')).toBeTruthy();
    expect(screen.getByText(/Turn on Body under Show in App/)).toBeTruthy();
    expect(screen.queryByText('81 cm')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Entry' })).toBeDisabled();
    await press('Open Settings');
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });

  it('waits when a link opens it before anything is loaded', async () => {
    mockLive = null;
    await show(<MeasuresScreen />);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });
});

describe('All Entries', () => {
  const two = () =>
    seed(
      row('a', '2025-12-30', { waist_cm: 82 }),
      row('b', '2026-11-30', { waist_cm: 81, bf_percent: 17 }),
      row('c', '2026-11-30', { waist_cm: 80 }),
    );

  it('lists the days newest first, each with its summary, and opens one', async () => {
    await two();
    await show(<EntriesScreen />);
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual([
      'November 2026',
      'December 2025',
    ]);
    expect(screen.getByText('Tue, Dec 30, 2025')).toBeTruthy();
    await fireEvent.press(screen.getByText('Mon, Nov 30'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/measures/edit', params: { date: '2026-11-30' } });
  });

  it('deletes a day once confirmed, every row on it', async () => {
    await two();
    await show(<EntriesScreen />);
    await press('Delete Mon, Nov 30');
    expect(alert.mock.calls[0]![0]).toBe('Delete the entry for Mon, Nov 30?');
    await answer('Cancel');
    expect(measurements()).toHaveLength(3);
    await press('Delete Mon, Nov 30');
    await answer('Delete Entry');
    await waitFor(() => expect(screen.queryByText('Mon, Nov 30')).toBeNull());
    expect(measurements().map((m) => m.id)).toEqual(['a']);
  });

  it('writes nothing for a day deleted on another phone while it asked', async () => {
    await two();
    await show(<EntriesScreen />);
    await press('Delete Tue, Dec 30, 2025');
    await synced(gone('a'));
    const write = jest.spyOn(p.store, 'write');
    await answer('Delete Entry');
    expect(write).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why when deleting fails, and says when there are none', async () => {
    await seed(row('a', TUE, { waist_cm: 82 }));
    await show(<EntriesScreen />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await press('Delete Today');
    await answer('Delete Entry');
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Couldn’t Delete', 'The disk is full'));
    await synced(gone('a'));
    expect(screen.getByText('No entries yet.')).toBeTruthy();
  });
});

describe('the form', () => {
  it('adds an entry in inches, only with what was filled in', async () => {
    await seed(settings({ unit_length: 'in' }));
    await show(<MeasureEditScreen date={null} />);
    expect(screen.getByText('New Entry')).toBeTruthy();
    expect(screen.queryByText('Delete Entry')).toBeNull();
    expect(screen.getByLabelText('Date').props.value).toBe(TUE);
    expect(mockDirty).toBe(false);
    await press('Save');
    expect(screen.getByText('Enter at least one value')).toBeTruthy();
    await type('Waist (in)', '32');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mockDirty).toBe(true);
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(measurements()).toEqual([expect.objectContaining({ date: TUE, chest_cm: null })]);
    expect(measurements()[0]!.waist_cm).toBeCloseTo(81.28, 4);
  });

  it('says what’s wrong with a number or a date, and keeps what was typed', async () => {
    await show(<MeasureEditScreen date={null} />);
    await type('Neck (cm)', 'thick');
    await press('Save');
    expect(screen.getByRole('alert').props.children).toBe('Neck: enter a number');
    await type('Neck (cm)', '40');
    await type('Date', '2026-02-30');
    await press('Save');
    expect(screen.getByRole('alert').props.children).toBe('That date doesn’t exist');
    await type('Date', 'today');
    await press('Save');
    expect(screen.getByRole('alert').props.children).toBe('Enter a date as YYYY-MM-DD');
    expect(screen.getByLabelText('Neck (cm)').props.value).toBe('40');
    expect(measurements()).toEqual([]);
  });

  it('keeps what was typed when saving fails, and saves on the next try', async () => {
    await show(<MeasureEditScreen date={null} />);
    await type('Neck (cm)', '40');
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await press('Save');
    expect((await screen.findByRole('alert')).props.children).toBe('The disk is full');
    expect(mockBack).not.toHaveBeenCalled();
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(measurements()[0]!.neck_cm).toBe(40);
  });

  it('adding to a date that has an entry keeps its values for the fields left empty', async () => {
    await seed(row('a', TUE, { waist_cm: 82, bf_percent: 17 }));
    await show(<MeasureEditScreen date={null} />);
    expect(screen.getByText(/That date already has an entry/)).toBeTruthy();
    await type('Chest (cm)', '100');
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(measurements()).toEqual([
      expect.objectContaining({ id: 'a', date: TUE, waist_cm: 82, bf_percent: 17, chest_cm: 100 }),
    ]);
  });

  it('fields not touched stay exactly as stored, a change synced in while it’s open included', async () => {
    await seed(settings({ unit_length: 'in' }), row('a', '2026-11-30', { waist_cm: 81.3, chest_cm: 100 }));
    await show(<MeasureEditScreen date="2026-11-30" />);
    expect(screen.getByText('Edit Entry')).toBeTruthy();
    expect(screen.getByLabelText('Waist (in)').props.value).toBe('32.01');
    await type('Chest (in)', '40');
    await synced(row('a', '2026-11-30', { waist_cm: 81.3, chest_cm: 100, neck_cm: 38 }));
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    const [m] = measurements();
    expect(m).toMatchObject({ waist_cm: 81.3, neck_cm: 38 });
    expect(m!.chest_cm).toBeCloseTo(101.6, 4);
  });

  it('typed numbers keep the unit they were typed in when the setting changes', async () => {
    await show(<MeasureEditScreen date={null} />);
    await type('Waist (cm)', '80');
    await synced(settings({ unit_length: 'in' }));
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(measurements()[0]!.waist_cm).toBe(80);
  });

  it('moves an entry to another date', async () => {
    await seed(row('a', '2026-11-30', { waist_cm: 81 }));
    await show(<MeasureEditScreen date="2026-11-30" />);
    await type('Date', '2026-11-29');
    await press('Save');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(measurements()).toEqual([expect.objectContaining({ date: '2026-11-29', waist_cm: 81 })]);
    expect(screen.queryByText('This entry was deleted.')).toBeNull();
  });

  it('deletes an entry once confirmed', async () => {
    await seed(row('a', TUE, { waist_cm: 82 }));
    await show(<MeasureEditScreen date={TUE} />);
    await press('Delete Entry');
    await answer('Cancel');
    expect(measurements()).toHaveLength(1);
    expect(mockBack).not.toHaveBeenCalled();
    await press('Delete Entry');
    await answer('Delete Entry');
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(measurements()).toEqual([]);
  });

  it('says so when the entry was deleted on another phone, and doesn’t bring it back', async () => {
    await seed(row('a', TUE, { waist_cm: 82 }));
    await show(<MeasureEditScreen date={TUE} />);
    await type('Waist (cm)', '83');
    await synced(gone('a'));
    expect(screen.getByRole('alert').props.children).toBe('This entry was deleted.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByText('Delete Entry')).toBeNull();
    expect(screen.getByLabelText('Waist (cm)').props.value).toBe('83');
  });

  it('a link to a day with no entry starts one for that day', async () => {
    await show(<MeasureEditScreen date="2026-11-20" />);
    expect(screen.getByText('New Entry')).toBeTruthy();
    expect(screen.getByLabelText('Date').props.value).toBe('2026-11-20');
    expect(screen.queryByText('Delete Entry')).toBeNull();
  });

  it('can be closed before anything is loaded', async () => {
    mockLive = null;
    await show(<MeasureEditScreen date={null} />);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await press('Cancel');
    expect(mockBack).toHaveBeenCalled();
  });
});

it('at the largest text an entry’s summary isn’t cut off', async () => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3 } });
  await seed(row('a', TUE, { waist_cm: 82, neck_cm: 40, chest_cm: 100, hips_cm: 95 }));
  await show(<EntriesScreen />);
  expect(
    screen.getByText('Neck 40 cm · Chest 100 cm · Waist 82 cm · Hips 95 cm').props.numberOfLines,
  ).toBeUndefined();
});
