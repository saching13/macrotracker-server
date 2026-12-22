import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { act } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { LiveWorkout } from '../../src/workout/live';
import { exercisesOf, setsOf } from '../../src/workout/session';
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

describe('text still being typed', () => {
  const weight = () => screen.getAllByLabelText(/^Set 1 weight/)[0]!;
  // By id: an edited set moves within the stored list.
  let first = '';
  const stored = () => p.live.getSnapshot().session!.sets.find((x) => x.id === first)!;

  beforeEach(async () => {
    await p.live.startRoutine(p.live.getSnapshot().routines[0]!.id);
    const session = p.live.getSnapshot().session!;
    first = setsOf(session, exercisesOf(session)[0]!.id)[0]!.id;
  });

  it('is saved when the screen closes without a blur (Minimize, Android’s Back)', async () => {
    const view = await show(<LiveScreen />);
    const lib = exercisesOf(p.live.getSnapshot().session!)[0]!;
    await fireEvent.changeText(weight(), '82.5');
    await fireEvent.changeText(screen.getByLabelText('Workout title'), 'Heavy day');
    await fireEvent.changeText(screen.getAllByLabelText(`${lib.exercise_title} pinned note`)[0]!, 'Seat 4');
    await act(async () => view.unmount());
    await waitFor(() => expect(stored().weight_kg).toBe(82.5));
    expect(p.live.getSnapshot().session!.workout.title).toBe('Heavy day');
    expect(p.live.getSnapshot().library.get(lib.exercise_id)!.pinned_note).toBe('Seat 4');
  });

  it('counts when finishing', async () => {
    await show(<LiveScreen />);
    await fireEvent.changeText(weight(), '82.5');
    await fireEvent.press(screen.getByTestId('finish-workout'));
    await waitFor(() => expect(stored().weight_kg).toBe(82.5));
  });

  it('goes with a discarded workout, without an error', async () => {
    const update = jest.spyOn(p.live, 'updateSet');
    await show(<LiveScreen />);
    await fireEvent.changeText(weight(), '82.5');
    await act(() => p.live.discard());
    expect(update).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

it('discards only once the question has closed, so two modals never close together', async () => {
  await p.live.quickStart();
  await show(<LiveScreen />);
  await fireEvent.press(screen.getByText('Discard workout'));
  await fireEvent.press(screen.getAllByText('Discard workout').at(-1)!);
  expect(p.live.getSnapshot().session).not.toBeNull();
  // Jest drops a closed modal without its onDismiss, so the sheet's fallback timer runs it.
  await waitFor(() => expect(p.live.getSnapshot().session).toBeNull(), { timeout: 3000 });
  expect(mockBack).toHaveBeenCalledTimes(1);
});
