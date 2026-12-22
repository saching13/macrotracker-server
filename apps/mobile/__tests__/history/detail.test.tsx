import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WorkoutDetail } from '../../src/history/ui/workout-detail';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* A finished workout's screen on a real local database; the navigator is a stub. */

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush, back: mockBack, canGoBack: () => true }),
}));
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

const up = (table: LocalWrite['table'], row: Record<string, unknown>): LocalWrite => ({
  table,
  op: 'upsert',
  row,
});

let p: WorkoutPhone;
beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

it('shows an archived exercise by its type and title', async () => {
  p = await workoutPhone(new ManualClock());
  const library = libraryAndRoutine().map((w) =>
    w.op === 'upsert' && w.table === 'fit_exercises' && (w.row.id === IDS.plank || w.row.id === IDS.bike)
      ? { ...w, row: { ...w.row, archived: true } }
      : w,
  );
  await p.seed([
    ...library,
    up('fit_workouts', {
      id: 'core',
      routine_id: null,
      schedule_slot: null,
      title: 'Core',
      notes: null,
      started_at: '2026-11-24T08:00:00.000Z',
      ended_at: '2026-11-24T08:30:00.000Z',
      local_date: '2026-11-24',
    }),
    up('fit_workout_exercises', {
      id: 'core-we',
      workout_id: 'core',
      exercise_id: IDS.plank,
      exercise_title: 'Plank',
      substituted_for: IDS.bike,
      position: 0,
      superset_group: null,
      notes: null,
    }),
    up('fit_workout_sets', {
      id: 'core-s1',
      workout_exercise_id: 'core-we',
      position: 0,
      type: 'normal',
      weight_kg: null,
      reps: null,
      duration_s: 90,
      distance_m: null,
      rpe: null,
      rir: null,
      custom_metric: null,
      completed_at: '2026-11-24T08:10:00.000Z',
      target_weight_kg: null,
      target_reps: null,
      target_reason: null,
    }),
  ]);
  await p.live.load();
  expect(p.live.getSnapshot().library.has(IDS.plank)).toBe(false);
  mockLive = p.live;
  await show(<WorkoutDetail id="core" />);
  // A duration set, not an empty weight × reps one.
  expect(screen.getByText('1:30')).toBeTruthy();
  expect(screen.getByText('Instead of Cycling')).toBeTruthy();
});

describe('a past workout', () => {
  let alert: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;
  const answer = (text: string) =>
    act(async () => alert.mock.calls.at(-1)![2]!.find((b) => b.text === text)!.onPress!());
  const menu = (name: string) => screen.getByRole('menuitem', { name });
  const seed = async (writes: LocalWrite[]) => {
    await p.seed(writes);
    await p.live.load();
  };
  beforeEach(async () => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    p = await workoutPhone(new ManualClock());
    await seed([...libraryAndRoutine(), ...lastWeeksBench()]);
    mockLive = p.live;
  });

  it('shows its day and times, totals, records, notes and exercises', async () => {
    const w = (await p.rows('fit_workouts'))[0]!;
    const we = (await p.rows('fit_workout_exercises'))[0]!;
    const s = (await p.rows('fit_workout_sets')).find((x) => x.id === 'old-s1')!;
    await seed([
      up('fit_workouts', { ...w, notes: 'Slept badly' }),
      // A lighter one before it, so it has records to break.
      up('fit_workouts', {
        ...w,
        id: 'first-w',
        started_at: '2026-11-17T08:00:00.000Z',
        ended_at: '2026-11-17T09:00:00.000Z',
        local_date: '2026-11-17',
      }),
      up('fit_workout_exercises', { ...we, id: 'first-we', workout_id: 'first-w' }),
      up('fit_workout_sets', { ...s, id: 'first-s', workout_exercise_id: 'first-we', weight_kg: 80 }),
    ]);
    await show(<WorkoutDetail id="old-w" />);
    expect(screen.getByRole('header', { name: 'Push A' })).toBeTruthy();
    expect(screen.getByText(/^Tue, Nov 24.* · \d\d:\d\d – \d\d:\d\d$/)).toBeTruthy();
    expect(screen.getByLabelText('Duration: 1:00:00')).toBeTruthy();
    expect(screen.getByLabelText(/^Volume: [\d,]+ kg$/)).toBeTruthy();
    expect(screen.getByLabelText('Sets: 3')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Records' })).toBeTruthy();
    expect(screen.getByLabelText('Bench Press (Barbell), Heaviest weight')).toBeTruthy();
    expect(screen.getByText('Slept badly')).toBeTruthy();
    expect(screen.getByText('90 kg × 8')).toBeTruthy();
  });

  it('opens its editor', async () => {
    await show(<WorkoutDetail id="old-w" />);
    await fireEvent.press(screen.getByRole('button', { name: 'Edit' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/workouts/[id]/edit', params: { id: 'old-w' } });
  });

  it('saves it as a routine and opens that', async () => {
    await show(<WorkoutDetail id="old-w" />);
    await fireEvent.press(menu('Save as Routine'));
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    const made = (await p.rows('fit_routines')).find((r) => r.id !== IDS.routine)!;
    expect(made).toMatchObject({ title: 'Push A' });
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/routines/[id]', params: { id: made.id } });
  });

  it('says why when saving it as a routine fails', async () => {
    await show(<WorkoutDetail id="old-w" />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(menu('Save as Routine'));
    expect((await screen.findByRole('alert')).props.children).toBe('The disk is full');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('deletes it once confirmed, and closes', async () => {
    await show(<WorkoutDetail id="old-w" />);
    await fireEvent.press(menu('Delete Workout'));
    expect(alert.mock.calls[0]![0]).toBe('Delete “Push A”?');
    await answer('Cancel');
    expect(mockBack).not.toHaveBeenCalled();
    await fireEvent.press(menu('Delete Workout'));
    await answer('Delete');
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(await p.rows('fit_workouts')).toEqual([]);
    expect(await p.rows('fit_workout_sets')).toEqual([]);
    // Not the message for one deleted elsewhere, while the screen slides away.
    expect(screen.queryByText(/isn’t on this phone/)).toBeNull();
  });

  it('stays, and says why, when deleting fails', async () => {
    await show(<WorkoutDetail id="old-w" />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(menu('Delete Workout'));
    await answer('Delete');
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Couldn’t Delete', 'The disk is full'));
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('says so when it’s deleted on another phone, while asking too', async () => {
    await show(<WorkoutDetail id="old-w" />);
    await fireEvent.press(menu('Delete Workout'));
    await act(() => seed([{ table: 'fit_workouts', op: 'delete', id: 'old-w' }]));
    await answer('Cancel');
    expect(screen.getByText(/isn’t on this phone any more/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});
