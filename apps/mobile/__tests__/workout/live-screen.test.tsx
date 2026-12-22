import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { act } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { LiveWorkout } from '../../src/workout/live';
import { exercisesOf, setsOf } from '../../src/workout/session';
import { LiveScreen } from '../../src/workout/ui/live-screen';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
    push: mockPush,
    canGoBack: () => mockCanGoBack,
  }),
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
  expect(screen.getByText('Workout Saved')).toBeTruthy();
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
    await fireEvent.press(screen.getAllByRole('menuitem', { name: 'Add Note' })[1]!); // the first is the workout's
    await fireEvent.changeText(screen.getAllByLabelText(`${lib.exercise_title} pinned note`)[0]!, 'Seat 4');
    await act(async () => view.unmount());
    await waitFor(() => expect(stored().weight_kg).toBe(82.5));
    expect(p.live.getSnapshot().library.get(lib.exercise_id)!.pinned_note).toBe('Seat 4');
  });

  it('counts when finishing', async () => {
    await show(<LiveScreen />);
    await fireEvent.changeText(weight(), '82.5');
    await fireEvent.press(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(stored().weight_kg).toBe(82.5));
    expect(mockPush).toHaveBeenCalledWith('/finish');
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

describe('the workout’s menu, under its name', () => {
  beforeEach(() => p.live.quickStart());
  afterEach(() => jest.restoreAllMocks());
  const item = (name: string) => screen.getAllByRole('menuitem', { name })[0]!;
  const type = (text: string) =>
    jest
      .spyOn(Alert, 'prompt')
      .mockImplementation((_t, _m, buttons) =>
        (buttons as { onPress: (t?: string) => void }[]).at(-1)!.onPress(text),
      );

  it('renames it and adds a note', async () => {
    await show(<LiveScreen />);
    type('Heavy Day');
    await fireEvent.press(item('Rename'));
    await waitFor(() => expect(p.live.getSnapshot().session!.workout.title).toBe('Heavy Day'));
    type('Slept badly');
    await fireEvent.press(item('Add Note'));
    await waitFor(() => expect(p.live.getSnapshot().session!.workout.notes).toBe('Slept badly'));
    expect(item('Edit Note')).toBeTruthy();
    type('  ');
    await fireEvent.press(item('Edit Note'));
    await waitFor(() => expect(p.live.getSnapshot().session!.workout.notes).toBeNull());
  });

  it('discards it only after asking', async () => {
    const ask = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons![0]!.onPress!());
    await show(<LiveScreen />);
    await fireEvent.press(item('Discard Workout'));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(p.live.getSnapshot().session).not.toBeNull();
    ask.mockImplementation((_t, _m, buttons) => buttons!.at(-1)!.onPress!());
    await fireEvent.press(item('Discard Workout'));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(p.live.getSnapshot().session).toBeNull();
  });
});

it('an exercise’s menu adds warm-ups, reorders and removes', async () => {
  await p.live.startRoutine(p.live.getSnapshot().routines[0]!.id);
  await show(<LiveScreen />);
  const titles = () => exercisesOf(p.live.getSnapshot().session!).map((e) => e.exercise_title);
  const [bench, row] = titles();
  const sets = p.live.getSnapshot().session!.sets.length;
  const first = (name: string) => screen.getAllByRole('menuitem', { name })[0]!;
  expect(first('Move Up').props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(first('Add Warm-up Sets'));
  await waitFor(() => expect(p.live.getSnapshot().session!.sets.length).toBeGreaterThan(sets));
  await fireEvent.press(first('Move Down'));
  await waitFor(() => expect(titles().slice(0, 2)).toEqual([row, bench]));
  await fireEvent.press(first('Remove'));
  await waitFor(() => expect(titles()).not.toContain(row));
});

it('a set’s menu changes its type, and a screen reader hears it', async () => {
  await p.live.startRoutine(p.live.getSnapshot().routines[0]!.id);
  await show(<LiveScreen />);
  await fireEvent.press(screen.getAllByRole('menuitem', { name: 'Drop Set' })[0]!);
  expect(await screen.findByLabelText('Complete drop set')).toBeTruthy();
});

it('keeps RIR after minimizing', async () => {
  await p.live.startRoutine(p.live.getSnapshot().routines[0]!.id);
  const view = await show(<LiveScreen />);
  await fireEvent.press(screen.getAllByLabelText('Log RIR instead')[0]!);
  await act(async () => view.unmount());
  await show(<LiveScreen />);
  expect(screen.getAllByLabelText('Log RPE instead')).toHaveLength(1);
});

it('an exercise archived during the workout keeps its columns', async () => {
  await p.live.quickStart();
  await p.live.addExercise(IDS.plank);
  const plank = (await p.rows('fit_exercises')).find((r) => r.id === IDS.plank)!;
  await p.live.save([{ table: 'fit_exercises', op: 'upsert', row: { ...plank, archived: true } }]);
  await show(<LiveScreen />);
  expect(screen.getByText('Plank')).toBeTruthy();
  expect(screen.getByLabelText('Set 1 time')).toBeTruthy();
});
