import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatsSourcesProvider } from '../../src/stats/use-stats';
import { ExerciseScreen } from '../../src/stats/ui/exercise-screen';
import { LibraryScreen } from '../../src/stats/ui/library-screen';
import { ProgressScreen } from '../../src/stats/ui/progress-screen';
import { ReportScreen } from '../../src/stats/ui/report-screen';
import { StatisticsScreen } from '../../src/stats/ui/statistics-screen';
import type { LiveWorkout } from '../../src/workout/live';
import { fixtureWrites, input } from '../../test/stats';
import { ManualClock } from '../../test/timers';
import { type WorkoutPhone, workoutPhone } from '../../test/workout';

/*
 * The statistics screens on a phone holding the golden history (today is
 * 2026-12-10): the navigator is a stub and the live workout is the phone's.
 */

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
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
const sources = { bodyWeights: input.body_weights, profile: input.profile };
const show = (ui: ReactNode, withSources = false) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      {withSources ? <StatsSourcesProvider sources={sources}>{ui}</StatsSourcesProvider> : ui}
    </SafeAreaProvider>,
  );

let p: WorkoutPhone;
beforeAll(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T12:00:00'));
});
afterAll(() => jest.restoreAllMocks());
beforeEach(async () => {
  mockPush.mockClear();
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-10' });
  await p.seed(fixtureWrites());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => p.live.stop());

describe('Progress', () => {
  it('shows the profile header, the last 7 days and the body graph modes', async () => {
    await show(<ProgressScreen />);
    expect(screen.getByLabelText('Workouts: 10')).toBeTruthy();
    expect(screen.getByText(/hours this week$/)).toBeTruthy();
    expect(screen.getByLabelText('2026-12-10, today: rest')).toBeTruthy();
    expect(screen.getByLabelText('2026-12-08: trained')).toBeTruthy();
    expect(screen.getByLabelText(/^Front: .*Chest/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Body graph: Frequency'));
    // Squats on Dec 7 were only warm-ups: that day doesn't count for the quads.
    expect(screen.getByLabelText(/Biceps 2 days, Forearms 1 day, Quadriceps 1 day/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Body graph: Recovery'));
    expect(screen.getByLabelText(/Quadriceps Recovering, 72%/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Monthly report, November 2026'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/report',
      params: { period: 'month', date: '2026-11-01' },
    });
  });
});

describe('Exercises', () => {
  it('lists, searches and filters the library', async () => {
    await show(<LibraryScreen />);
    expect(screen.getByText('8 exercises')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Search exercises'), 'press');
    expect(screen.getByText('1 exercise')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Search exercises'), '');
    await fireEvent.press(screen.getByLabelText('Muscles: Hamstrings'));
    expect(screen.getByText('Deadlift (Barbell)')).toBeTruthy();
    expect(screen.queryByText('Squat (Barbell)')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Deadlift (Barbell)'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/exercises/[id]', params: { id: 'deadlift' } });
  });

  it('shows records, set records, history, and strength level once the sources are there', async () => {
    await show(<ExerciseScreen id="bench" />, true);
    expect(screen.getByLabelText(/^Heaviest weight: /)).toBeTruthy();
    expect(screen.getByLabelText(/^Best 1RM: /)).toBeTruthy();
    expect(screen.getByText('Set records'.toUpperCase())).toBeTruthy();
    expect(screen.getByText('STRENGTH LEVEL')).toBeTruthy();
    expect(screen.getByText(/× body weight$/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Heaviest weight: /));
    expect(mockPush).toHaveBeenCalled();
  });

  it('says why strength level is unavailable without the profile', async () => {
    await show(<ExerciseScreen id="squat" />);
    expect(screen.getByText(/MacroTracker profile/)).toBeTruthy();
  });
});

describe('Statistics and reports', () => {
  it('shows sets per muscle, distribution and main exercises for a range', async () => {
    await show(<StatisticsScreen />);
    expect(screen.getAllByLabelText(/^Quadriceps: \d[^.]*$/)).toHaveLength(2);
    await fireEvent.press(screen.getByLabelText('Range: Year'));
    expect(screen.getAllByLabelText(/^Bench Press \(Barbell\), \d+ sessions/).length).toBe(1);
  });

  it('steps between months, back to the first workout and not past now', async () => {
    await show(<ReportScreen period="month" date="2026-11-01" />);
    expect(screen.getByText('November 2026')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Previous month'));
    expect(screen.getByText('October 2026')).toBeTruthy();
    expect(screen.getByLabelText('Previous month').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByLabelText('Next month'));
    await fireEvent.press(screen.getByLabelText('Next month'));
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(screen.getByLabelText('Next month').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('a record set in the live workout opens the workout screen, not the history', async () => {
    // The golden history's w08 (Nov 20) is still going: it's the phone's live session.
    const session = p.live.getSnapshot().session!;
    expect(session.workout.id).toBe('w08');
    await p.live.updateSet('s37', { weight_kg: 200, reps: 5 });
    await p.live.toggleSet('s37');
    await show(<ReportScreen period="month" date="2026-11-01" />);
    await fireEvent.press(
      screen.getByLabelText(/^Bench Press \(Barbell\), Heaviest weight 200 kg · Nov 20$/),
    );
    expect(mockPush).toHaveBeenLastCalledWith('/workout');
    // A finished workout's record still opens its detail.
    const finished = screen.getAllByLabelText(/, (Heaviest weight|Best 1RM|Most reps) .* · Nov [12]$/);
    await fireEvent.press(finished[0]!);
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/workouts/[id]',
      params: { id: expect.stringMatching(/^w0[67]$/) },
    });
  });

  it('a year in review has the months', async () => {
    await show(<ReportScreen period="year" date="2026-01-01" />);
    expect(screen.getByText('2026')).toBeTruthy();
    expect(screen.getByText('WORKOUTS PER MONTH')).toBeTruthy();
    expect(screen.getByText(/^Busiest: /)).toBeTruthy();
  });
});
