import { render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WorkoutDetail } from '../../src/history/ui/workout-detail';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* A finished workout's screen on a real local database; the navigator is a stub. */

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: jest.fn() }),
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
afterEach(() => p.live.stop());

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
