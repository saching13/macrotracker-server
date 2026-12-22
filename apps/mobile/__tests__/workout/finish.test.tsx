import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ReopenWorkout } from '../../src/navigation/reopen-workout';
import type { LiveWorkout } from '../../src/workout/live';
import { FinishScreen } from '../../src/workout/ui/finish-screen';
import { WorkoutAccessory } from '../../src/workout/ui/workout-accessory';
import { ManualClock } from '../../test/timers';
import { libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

const mockBack = jest.fn();
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({
    back: mockBack,
    navigate: mockNavigate,
    replace: jest.fn(),
    canGoBack: () => true,
  }),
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
const snap = () => p.live.getSnapshot();
const start = () => p.live.startRoutine(snap().routines[0]!.id);
beforeEach(async () => {
  jest.clearAllMocks();
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-01' });
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

describe('Finish', () => {
  beforeEach(async () => {
    await start();
    await p.live.toggleSet(snap().session!.sets[0]!.id);
  });

  it('saves the name and notes, and leaves the summary to the workout under it', async () => {
    await show(<FinishScreen />);
    expect(screen.getByText(/sets not done are left out\.$/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Heavy Push');
    await fireEvent.changeText(screen.getByLabelText('Notes'), 'Good');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(snap().session).toBeNull();
    expect(snap().finished).toMatchObject({ title: 'Heavy Push' });
    expect(snap().past.workouts[0]).toMatchObject({ title: 'Heavy Push', notes: 'Good' });
  });

  it('stays open and says why when saving fails', async () => {
    await show(<FinishScreen />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.changeText(screen.getByLabelText('Notes'), 'Good');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The disk is full')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Notes').props.value).toBe('Good');
  });

  it('Cancel changes nothing', async () => {
    await show(<FinishScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(snap().session).not.toBeNull();
  });
});

it('Finish closes itself when no workout is running', async () => {
  await show(<FinishScreen />);
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('the bar shows the workout and its rest, and opens it', async () => {
  await start();
  await p.live.toggleSet(snap().session!.sets[0]!.id);
  await show(<WorkoutAccessory />);
  expect(screen.getByText('Push A')).toBeTruthy();
  expect(screen.getByText(/^Rest \d+:\d\d$/)).toBeTruthy();
  await act(() => p.live.skipRest());
  expect(screen.queryByText(/^Rest /)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^Push A/ }));
  expect(mockNavigate).toHaveBeenCalledWith('/workout');
});

describe('reopening after the app was killed', () => {
  it('opens a workout found at launch, once', async () => {
    await start();
    await show(<ReopenWorkout />);
    expect(mockNavigate).toHaveBeenCalledWith('/workout');
    await act(() => p.live.load()); // a sync, with the workout minimized
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it('leaves a workout started later alone', async () => {
    await show(<ReopenWorkout />);
    await act(async () => void (await start()));
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
