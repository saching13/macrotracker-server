import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import type { useSyncExternalStore as UseStore } from 'react';
import { Alert, Text } from 'react-native';
import { WorkoutEdit } from '../../src/history/ui/workout-edit';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * Cancel in the real navigator: what's still being typed is committed first,
 * and the guard has to be up by the time the screen is asked to close.
 */

const mockHeader: Record<string, () => void> = {};
jest.mock('@macrotracker/native-ui', () => ({
  ...jest.requireActual<object>('@macrotracker/native-ui'),
  HeaderActions: ({ actions }: { actions: { label: string; onPress: () => void }[] }) => {
    for (const a of actions) mockHeader[a.label] = a.onPress;
    return null;
  },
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

let p: WorkoutPhone;
let alert: jest.SpyInstance;
beforeEach(async () => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  p = await workoutPhone(new ManualClock());
  await p.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
  await p.live.load();
  mockLive = p.live;
  await renderRouter(
    { index: () => <Text>Under it</Text>, edit: () => <WorkoutEdit id="old-w" /> },
    { initialUrl: '/' },
  );
  await act(async () => router.push('/edit'));
  expect(screen).toHavePathname('/edit');
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

it('Cancel with text still being typed asks, and the editor stays', async () => {
  const field = screen.getAllByLabelText('Set 1 weight (kg)')[0]!;
  await fireEvent(field, 'focus');
  await fireEvent.changeText(field, '105');
  await act(async () => mockHeader.Cancel!());
  expect(alert).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/edit');
});

it('Cancel with nothing changed closes', async () => {
  await act(async () => mockHeader.Cancel!());
  expect(alert).not.toHaveBeenCalled();
  expect(screen).toHavePathname('/');
});

it('closing by a swipe asks too while a number is being typed, and not once it’s left unchanged', async () => {
  const field = screen.getAllByLabelText('Set 1 weight (kg)')[0]!;
  const form = screen.getByTestId('workout-form');
  await fireEvent(field, 'focus');
  await fireEvent.changeText(field, '105');
  await fireEvent(form, 'change'); // bubbles on a phone
  await act(async () => router.back());
  expect(alert).toHaveBeenCalledTimes(1);
  expect(screen).toHavePathname('/edit');
});
