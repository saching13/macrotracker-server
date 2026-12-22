import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatsSourcesProvider } from '../../src/stats/use-stats';
import { ExerciseScreen } from '../../src/stats/ui/exercise-screen';
import { LibraryScreen } from '../../src/stats/ui/library-screen';
import type { LiveWorkout } from '../../src/workout/live';
import { fixtureWrites, input } from '../../test/stats';
import { ManualClock } from '../../test/timers';
import { type WorkoutPhone, workoutPhone } from '../../test/workout';

/*
 * The exercise screens on a phone holding the golden history (today is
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
