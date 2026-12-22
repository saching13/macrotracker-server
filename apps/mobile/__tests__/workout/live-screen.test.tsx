import { render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { act } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { LiveWorkout } from '../../src/workout/live';
import { LiveScreen } from '../../src/workout/ui/live-screen';
import { ManualClock } from '../../test/timers';
import { libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => mockCanGoBack }),
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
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
beforeEach(async () => {
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack = true;
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-01' });
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => p.live.stop());

it('closes itself when there is no workout to show', async () => {
  await show(<LiveScreen />);
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('goes to the Workout tab when it has nothing under it', async () => {
  mockCanGoBack = false;
  await show(<LiveScreen />);
  expect(mockReplace).toHaveBeenCalledWith('/');
});

it('closes once a discarded workout is gone', async () => {
  await p.live.quickStart();
  await show(<LiveScreen />);
  expect(mockBack).not.toHaveBeenCalled();
  await act(() => p.live.discard());
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('stays open for the summary of a saved workout until Done', async () => {
  await p.live.startRoutine(p.live.getSnapshot().routines[0]!.id);
  await p.live.toggleSet(p.live.getSnapshot().session!.sets[0]!.id);
  await show(<LiveScreen />);
  await act(() => p.live.finish({ title: 'Push A', notes: null }));
  expect(screen.getByText('Workout saved')).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
  await act(async () => p.live.dismissFinished());
  expect(mockBack).toHaveBeenCalledTimes(1);
});
