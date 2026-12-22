import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Dimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ReportRoute from '../../app/(tabs)/(workout,history,exercises,progress)/report';
import { MusclesScreen } from '../../src/stats/ui/muscles-screen';
import { ProgressScreen } from '../../src/stats/ui/progress-screen';
import { ReportScreen } from '../../src/stats/ui/report-screen';
import { StatisticsScreen } from '../../src/stats/ui/statistics-screen';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { fixtureWrites } from '../../test/stats';
import { ManualClock } from '../../test/timers';
import { type WorkoutPhone, workoutPhone } from '../../test/workout';

/*
 * The statistics screens on a phone holding the golden history (today is
 * 2026-12-10): the navigator is a stub and the live workout is the phone's.
 */

const mockPush = jest.fn();
let mockParams: { period?: string; date?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush }),
  useIsFocused: () => true,
  useLocalSearchParams: () => mockParams,
}));

let mockLive: LiveWorkout | null = null;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  return {
    useLiveWorkout: () => {
      const live = mockLive!;
      return { live, snap: useSyncExternalStore(live.subscribe, live.getSnapshot) };
    },
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactNode) => render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

let p: WorkoutPhone;
async function phone(writes: LocalWrite[]) {
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-10' });
  if (writes.length) await p.seed(writes);
  await p.live.load();
  mockLive = p.live;
}
/** The same phone with nothing logged on it. */
const emptyPhone = () => {
  p.live.stop();
  return phone([]);
};
beforeAll(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T12:00:00'));
});
afterAll(() => jest.restoreAllMocks());
beforeEach(async () => {
  mockPush.mockClear();
  await phone(fixtureWrites());
});
afterEach(() => p.live.stop());

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const texts = () => JSON.stringify(screen.toJSON());

describe('Progress', () => {
  it('shows the weekly chart under its figure, for each metric', async () => {
    await show(<ProgressScreen />);
    expect(screen.getByText(/hours this week$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Duration per week, last 12 weeks\. Dec 7: /)).toBeTruthy();
    await fireEvent.press(tab('Volume'));
    expect(screen.getByText(/kg this week$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Volume per week, last 12 weeks\. Dec 7: /)).toBeTruthy();
    await fireEvent.press(tab('Reps'));
    expect(screen.getByText(/reps this week$/)).toBeTruthy();
  });

  it('shows each day trained in the last 7, the streak and the totals', async () => {
    await show(<ProgressScreen />);
    expect(screen.getByLabelText('Thu, Dec 10, today: rest')).toBeTruthy();
    expect(screen.getByLabelText('Tue, Dec 8: trained')).toBeTruthy();
    expect(screen.getByLabelText(/^Streak: \d+ weeks?$/)).toBeTruthy();
    expect(screen.getByLabelText('Total Workouts: 10')).toBeTruthy();
    expect(screen.getByLabelText(/^Lifetime Volume: [\d,]+ kg$/)).toBeTruthy();
  });

  it('opens the rest from rows, without Exercises', async () => {
    await show(<ProgressScreen />);
    for (const [row, href] of [
      ['Muscles', '/muscles'],
      ['Statistics', '/statistics'],
      ['Measurements', '/measures'],
      ['Photos', '/photos'],
      ['Reports', '/report'],
    ] as const) {
      await fireEvent.press(button(row));
      expect(mockPush).toHaveBeenLastCalledWith(href);
    }
    expect(screen.queryByRole('button', { name: 'Exercises' })).toBeNull();
  });

  it.each([
    ['body', 'Measurements'],
    ['photos', 'Photos'],
  ])('hides the row of the %s module when it is off', async (module, row) => {
    const snap = p.live.getSnapshot();
    const off = { ...snap, prefs: { ...snap.prefs, modules: { [module]: false } } };
    jest.spyOn(p.live, 'getSnapshot').mockReturnValue(off);
    await show(<ProgressScreen />);
    expect(screen.queryByRole('button', { name: row })).toBeNull();
    expect(button('Reports')).toBeTruthy();
  });

  it('says so with nothing logged', async () => {
    await emptyPhone();
    await show(<ProgressScreen />);
    expect(screen.getByText('No workouts in the last 12 weeks.')).toBeTruthy();
    expect(screen.queryByTestId('bar-selected')).toBeNull();
    expect(screen.getByLabelText('Streak: 0 weeks')).toBeTruthy();
    expect(texts()).not.toMatch(/NaN|Infinity/);
  });
});

describe('Muscles', () => {
  it('shades the figures and lists every muscle, by the last 7 days at first', async () => {
    await show(<MusclesScreen />);
    expect(screen.getByText('Muscles', { exact: true })).toBeTruthy();
    expect(screen.getByLabelText(/^Front: .*Chest/)).toBeTruthy();
    expect(screen.getByLabelText('Range: Last 7 Days')).toBeTruthy();
    expect(screen.getByLabelText(/^Chest: \d.* sets?$/)).toBeTruthy();
    expect(screen.getByLabelText('Neck: 0 sets')).toBeTruthy();
    // An exercise the library doesn't know counts as Other, which no figure can show.
    expect(screen.getByLabelText('Other: 1 set, Not on the figure')).toBeTruthy();
    expect(screen.queryByLabelText(/^Full body/)).toBeNull();
    await fireEvent.press(tab('Frequency'));
    // Squats on Dec 7 were only warm-ups: that day doesn't count for the quads.
    expect(screen.getByLabelText('Biceps: 2 days')).toBeTruthy();
    expect(screen.getByLabelText('Quadriceps: 1 day')).toBeTruthy();
  });

  it('a longer range drives the figures and the list, and keeps across modes', async () => {
    await show(<MusclesScreen />);
    const week = screen.getByLabelText(/^Chest: /).props.accessibilityLabel as string;
    await fireEvent.press(screen.getByRole('menuitem', { name: 'All Time' }));
    expect(screen.getByLabelText('Range: All Time')).toBeTruthy();
    const all = screen.getByLabelText(/^Chest: /).props.accessibilityLabel as string;
    expect(Number.parseFloat(all.slice(7))).toBeGreaterThan(Number.parseFloat(week.slice(7)));
    expect(screen.getByLabelText(/^Front: /).props.accessibilityLabel).toContain(all.replace(':', ''));
    await fireEvent.press(tab('Frequency'));
    expect(screen.getByLabelText('Range: All Time')).toBeTruthy();
    expect(screen.getByLabelText(/^Chest: [\d.]+ days? a week$/)).toBeTruthy();
  });

  it('recovery is about now: no range, and untouched muscles are fresh', async () => {
    await show(<MusclesScreen />);
    await fireEvent.press(tab('Recovery'));
    expect(screen.queryByLabelText(/^Range/)).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(screen.getByLabelText('Quadriceps: Recovering, 72%')).toBeTruthy();
    expect(screen.getByLabelText('Neck: Fresh, 100%')).toBeTruthy();
  });

  it('says so with nothing logged', async () => {
    await emptyPhone();
    await show(<MusclesScreen />);
    expect(screen.getByText('No sets in the last 7 days.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'All Time' }));
    expect(screen.getByText('No sets yet.')).toBeTruthy();
    await fireEvent.press(tab('Frequency'));
    expect(screen.getByText('No training days yet.')).toBeTruthy();
    await fireEvent.press(tab('Recovery'));
    expect(screen.getByText('Every muscle is fresh.')).toBeTruthy();
    expect(texts()).not.toMatch(/NaN|Infinity/);
  });
});

describe('Statistics', () => {
  const setRows = () => screen.getAllByLabelText(/^[A-Z][a-z ]+: [\d.]+ sets?$/);

  it('shows the six muscles with the most sets, then all of them', async () => {
    await show(<StatisticsScreen />);
    await fireEvent.press(tab('Year'));
    expect(setRows()).toHaveLength(6);
    await fireEvent.press(button('Show All'));
    expect(setRows().length).toBeGreaterThan(6);
    await fireEvent.press(button('Show Less'));
    expect(setRows()).toHaveLength(6);
  });

  it('compares shares with the period before, and has no body graph', async () => {
    await show(<StatisticsScreen />);
    expect(screen.getByLabelText(/^Quadriceps: \d+% \(was \d+%\)$/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Front: /)).toBeNull();
    // Nothing comes before all of it.
    await fireEvent.press(tab('All'));
    expect(screen.getByLabelText(/^Quadriceps: \d+%$/)).toBeTruthy();
    expect(screen.queryByText(/thin bar/)).toBeNull();
  });

  it('opens a main exercise', async () => {
    await show(<StatisticsScreen />);
    await fireEvent.press(tab('Year'));
    await fireEvent.press(button(/^Bench Press \(Barbell\), \d+ sessions/));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/exercises/[id]', params: { id: 'bench' } });
  });

  it('says so with nothing logged', async () => {
    await emptyPhone();
    await show(<StatisticsScreen />);
    for (const range of ['30 Days', '3 Months', 'Year', 'All']) {
      await fireEvent.press(tab(range));
      expect(screen.getAllByText('No working sets in this range.')).toHaveLength(2);
      expect(screen.getByText('No exercises in this range.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Show All' })).toBeNull();
    }
    expect(texts()).not.toMatch(/NaN|Infinity/);
  });
});

describe('Reports', () => {
  it('steps between months, back to the first workout and not past now', async () => {
    await show(<ReportScreen period="month" date="2026-11-01" />);
    expect(screen.getByText('November 2026')).toBeTruthy();
    await fireEvent.press(button('Previous month'));
    expect(screen.getByText('October 2026')).toBeTruthy();
    expect(button('Previous month')).toBeDisabled();
    await fireEvent.press(button('Next month'));
    await fireEvent.press(button('Next month'));
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(button('Next month')).toBeDisabled();
  });

  it('opens on last month', async () => {
    await show(<ReportScreen period="month" />);
    expect(screen.getByText('November 2026')).toBeTruthy();
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Month');
  });

  it('opens on this month or year when the first workout was in it', async () => {
    p.live.stop();
    await phone(
      fixtureWrites().map((w) =>
        w.table === 'fit_workouts' && w.op === 'upsert'
          ? ({ ...w, row: { ...w.row, local_date: '2026-12-02' } } as LocalWrite)
          : w,
      ),
    );
    await show(<ReportScreen period="month" />);
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(button('Previous month')).toBeEnabled();
    await screen.unmount();
    await show(<ReportScreen period="year" />);
    expect(screen.getByText('2026')).toBeTruthy();
  });

  it('switches to the year of the month shown, and back to that month', async () => {
    await show(<ReportScreen period="month" date="2026-10-01" />);
    await fireEvent.press(tab('Year'));
    expect(screen.getByText('2026')).toBeTruthy();
    expect(button('Next year')).toBeDisabled();
    await fireEvent.press(tab('Month'));
    expect(screen.getByText('October 2026')).toBeTruthy();
  });

  it('switches from a year stepped to, to the last month of it there is', async () => {
    await show(<ReportScreen period="year" date="2025-01-01" />);
    expect(screen.getByText('2025')).toBeTruthy();
    expect(screen.getByText('No workouts in 2025.')).toBeTruthy();
    await fireEvent.press(button('Next year'));
    await fireEvent.press(tab('Month'));
    expect(screen.getByText('December 2026')).toBeTruthy();
  });

  it('shows the totals against the period before', async () => {
    await show(<ReportScreen period="month" date="2026-11-01" />);
    expect(screen.getByLabelText(/^Workouts: \d+, October 2026: \d+$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Duration: .*, October 2026: /)).toBeTruthy();
    expect(screen.getByLabelText(/^Volume: [\d,]+ kg, October 2026: [\d,]+ kg$/)).toBeTruthy();
    expect(screen.getByLabelText(/^Sets: \d+, October 2026: \d+$/)).toBeTruthy();
  });

  it('a day on the calendar opens its workout', async () => {
    await show(<ReportScreen period="month" date="2026-11-01" />);
    await fireEvent.press(screen.getByTestId('day-2026-11-01'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/workouts/[id]', params: { id: 'w06' } });
    mockPush.mockClear();
    await fireEvent.press(screen.getByTestId('day-2026-11-30'));
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByText('No workout this day.')).toBeTruthy();
    await fireEvent.press(button('Previous month'));
    expect(screen.queryByText('No workout this day.')).toBeNull();
  });

  it('a day with two workouts lists them', async () => {
    const first = p.live.getSnapshot().past.workouts.find((w) => w.id === 'w06')!;
    await p.seed([{ table: 'fit_workouts', op: 'upsert', row: { ...first, id: 'again', title: 'Evening' } }]);
    await p.live.load();
    await show(<ReportScreen period="month" date="2026-11-01" />);
    await fireEvent.press(screen.getByTestId('day-2026-11-01'));
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(button(/^Evening, /));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/workouts/[id]', params: { id: 'again' } });
  });

  it('the live workout is on the calendar, and its day and its records open the workout screen', async () => {
    // The golden history's w08 (Nov 20) is still going: it's the phone's live session.
    const session = p.live.getSnapshot().session!;
    expect(session.workout.id).toBe('w08');
    await p.live.updateSet('s37', { weight_kg: 200, reps: 5 });
    await p.live.toggleSet('s37');
    await show(<ReportScreen period="month" date="2026-11-01" />);
    expect(screen.getByLabelText('2026-11-20: 1 workout')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('day-2026-11-20'));
    expect(mockPush).toHaveBeenLastCalledWith('/workout');
    mockPush.mockClear();
    await fireEvent.press(button(/^Bench Press \(Barbell\), Heaviest weight 200 kg · Nov 20$/));
    expect(mockPush).toHaveBeenLastCalledWith('/workout');
    // A finished workout's record still opens its detail.
    const finished = screen.getAllByLabelText(/, (Heaviest weight|Best 1RM|Most reps) .* · Nov [12]$/);
    await fireEvent.press(finished[0]!);
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/workouts/[id]',
      params: { id: expect.stringMatching(/^w0[67]$/) },
    });
  });

  it('a year has its workouts per month instead of the calendar', async () => {
    await show(<ReportScreen period="year" date="2026-01-01" />);
    expect(screen.getByText('2026')).toBeTruthy();
    expect(screen.getByText('Workouts per Month')).toBeTruthy();
    expect(screen.getByText(/^Busiest: \w+ 2026$/)).toBeTruthy();
    expect(screen.queryByTestId('day-2026-11-01')).toBeNull();
  });

  it('says so with nothing logged', async () => {
    await emptyPhone();
    await show(<ReportScreen period="month" />);
    expect(screen.getByLabelText('Workouts: 0, October 2026: 0')).toBeTruthy();
    expect(screen.getByText('No records this month.')).toBeTruthy();
    expect(screen.getByText('No working sets this month.')).toBeTruthy();
    expect(screen.getByText('No exercises this month.')).toBeTruthy();
    await fireEvent.press(tab('Year'));
    expect(screen.getByText('No workouts in 2026.')).toBeTruthy();
    expect(screen.queryByTestId('bar-selected')).toBeNull();
    expect(texts()).not.toMatch(/NaN|Infinity/);
  });
});

it('a link shows its own period and date, and a second one replaces it', async () => {
  mockParams = { period: 'year', date: '2026-05-05' };
  const view = await show(<ReportRoute />);
  expect(screen.getByText('2026')).toBeTruthy();
  mockParams = { period: 'month', date: '2026-10-01' };
  await view.rerender(
    <SafeAreaProvider initialMetrics={metrics}>
      <ReportRoute />
    </SafeAreaProvider>,
  );
  expect(screen.getByText('October 2026')).toBeTruthy();
  mockParams = { date: 'nonsense' };
  await view.rerender(
    <SafeAreaProvider initialMetrics={metrics}>
      <ReportRoute />
    </SafeAreaProvider>,
  );
  expect(screen.getByText('December 2026')).toBeTruthy();
});

it('the largest text puts the arrows under the month', async () => {
  const view = await show(<ReportScreen period="month" />);
  expect(screen.getByTestId('stepper')).toHaveStyle({ flexDirection: 'row' });
  await view.unmount();
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3.1 } });
  await show(<ReportScreen period="month" />);
  expect(screen.getByTestId('stepper')).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap' });
  expect(screen.getByRole('header', { name: 'November 2026' })).toHaveStyle({ width: '100%' });
});
