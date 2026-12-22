import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { defaultProgression, deleteRoutineWrites, loadRoutine } from '../../src/routines/editor';
import { RoutineScreen, setLines } from '../../src/routines/ui/routine-screen';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import type { RoutineSetRow } from '../../src/workout/types';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush, back: mockBack, navigate: mockNavigate }),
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
const open = () => show(<RoutineScreen id={IDS.routine} />);

let p: WorkoutPhone;
const snap = () => p.live.getSnapshot();
const seed = async (writes: LocalWrite[]) => {
  await p.seed(writes);
  await p.live.load();
};
const button = (name: string) => screen.getByRole('button', { name });
const item = (name: string) => screen.getByRole('menuitem', { name });
let alert: jest.SpyInstance;
let answer: 'cancel' | 'action';

beforeEach(async () => {
  jest.clearAllMocks();
  answer = 'action';
  alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_t, _m, b) =>
      b?.find((x) => (x.style === 'cancel') === (answer === 'cancel'))?.onPress?.(),
    );
  p = await workoutPhone(new ManualClock());
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

it('shows the routine’s name, folder and notes, and what each exercise plans', async () => {
  const bench = snap().routineExercises.find((e) => e.id === IDS.reBench)!;
  await seed([
    { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f1', title: 'Upper', position: 0 } },
    {
      table: 'fit_routines',
      op: 'upsert',
      row: { ...snap().routines[0]!, folder_id: 'f1', notes: 'Heavy day' },
    },
    {
      table: 'fit_routine_exercises',
      op: 'upsert',
      row: { ...bench, notes: 'Pause at the chest', progression: defaultProgression('double', 'kg') },
    },
  ]);
  await open();
  for (const text of [
    'Push A',
    'Upper',
    'Heavy day',
    'Bench Press (Barbell)',
    '2 × 3–5 · 100 kg',
    '1 × 6–8 · 90 kg · Failure',
    'Rest 3:00',
    'Pause at the chest',
    'Backup: Incline Press (Dumbbell)',
    'Double progression · +2.5 kg · Deload 10% after 3 misses',
    'Seated Row (Machine)',
    // One kind of set: its rest is on the same line, the default one when it has none.
    '2 × 8–10 · 60 kg · Rest 1:30',
    '2 × 10–12 · 14 kg · Rest 1:15',
  ]) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getAllByText('Superset A')).toHaveLength(2);
});

it('a routine without exercises says so', async () => {
  await seed([
    { table: 'fit_routines', op: 'upsert', row: { ...snap().routines[0]!, id: 'empty', title: 'Empty' } },
  ]);
  await show(<RoutineScreen id="empty" />);
  expect(screen.getByText('No exercises yet')).toBeTruthy();
});

it('Start Workout starts it, and says why when it can’t', async () => {
  await open();
  const write = jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
  await fireEvent.press(button('Start Workout'));
  expect(await screen.findByText('The disk is full')).toBeTruthy();
  expect(mockNavigate).not.toHaveBeenCalled();
  write.mockRestore();
  await fireEvent.press(button('Start Workout'));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/workout'));
  expect(snap().session!.workout.routine_id).toBe(IDS.routine);
});

it('during a workout Start is off, and says why', async () => {
  await p.live.quickStart();
  await open();
  expect(button('Start Workout').props.accessibilityState).toEqual({ disabled: true });
  expect(screen.getByText('Finish or discard the workout in progress to start this one.')).toBeTruthy();
});

it('Edit and the menu open the editor and the folders, and move it', async () => {
  await seed([
    {
      table: 'fit_routines',
      op: 'upsert',
      row: { ...snap().routines[0]!, id: 'r2', title: 'B', position: 1 },
    },
  ]);
  await open();
  await fireEvent.press(button('Edit'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/routines/[id]/edit', params: { id: IDS.routine } });
  expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
  await fireEvent.press(item('Move to Folder'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/move-routine', params: { id: IDS.routine } });
  expect(item('Move Up').props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(item('Move Down'));
  await waitFor(() => expect(snap().routines.find((r) => r.id === 'r2')!.position).toBe(0));
});

it('Delete asks, then removes the rows stored now and closes the screen', async () => {
  await open();
  answer = 'cancel';
  await act(() => fireEvent.press(item('Delete Routine')));
  expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual([
    'Delete “Push A”?',
    'Workouts done from it are kept.',
  ]);
  expect(snap().routines).toHaveLength(1);
  // A set syncs in while the confirmation is open.
  alert.mockImplementation((_t, _m, b) => {
    const set = snap().routineSets.find((s) => s.id === 'rs-b3')!;
    void seed([{ table: 'fit_routine_sets', op: 'upsert', row: { ...set, id: 'rs-b4', position: 3 } }]).then(
      () => b.at(-1).onPress(),
    );
  });
  await act(() => fireEvent.press(item('Delete Routine')));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(await p.rows('fit_routines')).toEqual([]);
  expect(await p.rows('fit_routine_sets')).toEqual([]);
  expect(await p.rows('fit_routine_exercises')).toEqual([]);
});

it('stays open and says why when Delete fails', async () => {
  await open();
  jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
  await fireEvent.press(item('Delete Routine'));
  expect(await screen.findByText('The disk is full')).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
});

it('doesn’t say the routine is missing while its own Delete closes the screen', async () => {
  await open();
  await fireEvent.press(item('Delete Routine'));
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  expect(snap().routines).toHaveLength(0);
  expect(screen.queryByText(/isn’t on this phone/)).toBeNull();
});

it('names an archived exercise, as the Workout tab does', async () => {
  const bench = snap().library.get(IDS.bench)!;
  await seed([{ table: 'fit_exercises', op: 'upsert', row: { ...bench.own!, archived: true } }]);
  expect(snap().library.has(IDS.bench)).toBe(false);
  await open();
  expect(screen.getByText(bench.title)).toBeTruthy();
});

it('a routine that’s gone, or was never here, says so', async () => {
  const gone = 'This routine isn’t on this phone. It was deleted, or hasn’t synced yet.';
  await open();
  await act(() => seed(deleteRoutineWrites(loadRoutine(snap(), IDS.routine)!)));
  expect(screen.getByText(gone)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
});

describe('setLines', () => {
  const set = (over: Partial<RoutineSetRow>): RoutineSetRow => ({
    id: 's',
    routine_exercise_id: 'e',
    position: 0,
    type: 'normal',
    reps_min: null,
    reps_max: null,
    weight_kg: null,
    duration_s: null,
    distance_m: null,
    rpe_target: null,
    rir_target: null,
    ...over,
  });
  it.each([
    ['weight_reps', [set({ reps_min: 5, reps_max: 5 })], ['1 × 5']],
    ['weight_reps', [set({ reps_min: 8 })], ['1 × 8+']],
    ['weight_reps', [set({ reps_max: 8 })], ['1 × up to 8']],
    ['weight_reps', [set({}), set({})], ['2 sets']],
    ['weight_reps', [set({})], ['1 set']],
    ['weight_reps', [set({ weight_kg: 60 }), set({ weight_kg: 60 })], ['2 sets · 60 kg']],
    [
      'weight_reps',
      [set({ type: 'warmup', reps_min: 10, reps_max: 10, weight_kg: 20 }), set({ rpe_target: 8 })],
      ['1 × 10 · 20 kg · Warm-up', '1 set · RPE 8'],
    ],
    ['bodyweight_reps', [set({ reps_max: 8, reps_min: 6, weight_kg: 10 })], ['1 × 6–8 · +10 kg']],
    ['bodyweight_assisted_reps', [set({ weight_kg: 10, rir_target: 2 })], ['1 set · −10 kg · RIR 2']],
    ['duration', [set({ duration_s: 90 }), set({ duration_s: 90 })], ['2 × 1:30']],
    ['distance_duration', [set({ distance_m: 5000, duration_s: 1500 })], ['1 × 5 km · 25:00']],
    ['weight_reps', [], ['No sets']],
  ] as const)('%s', (type, sets, lines) => {
    expect(setLines(sets, type, 'kg', 'km')).toEqual(lines);
  });
});
