import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MusclesScreen } from '../../src/stats/ui/muscles-screen';
import { ProgressScreen } from '../../src/stats/ui/progress-screen';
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
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush }),
  useIsFocused: () => true,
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
