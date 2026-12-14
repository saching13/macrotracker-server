import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WorkoutEdit } from '../../src/history/ui/workout-edit';
import { RoutineEditor } from '../../src/routines/ui/routine-editor';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * The editors as screens, on a real local database: the navigator is a stub
 * that renders the header button in place, and the live workout is the
 * phone's.
 */

jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => options.headerRight?.() ?? null,
  },
  usePreventRemove: jest.fn(),
  useRouter: () => ({ canGoBack: () => false, back: () => undefined }),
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

const preventRemove = jest.requireMock<{ usePreventRemove: jest.Mock }>('expo-router').usePreventRemove;
/** Whether leaving the screen now asks to discard changes. */
const dirty = () => preventRemove.mock.calls.at(-1)?.[0] as boolean;

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactNode) => render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

let p: WorkoutPhone;
beforeEach(async () => {
  preventRemove.mockClear();
  p = await workoutPhone(new ManualClock());
  await p.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => p.live.stop());

/** Types into a field (the first with the label) that keeps focus, the keyboard open: no blur. */
async function type(label: string, text: string) {
  const field = screen.getAllByLabelText(label)[0]!;
  await fireEvent(field, 'focus');
  await fireEvent.changeText(field, text);
}
const row = async (table: Parameters<WorkoutPhone['rows']>[0], id: string) =>
  (await p.rows(table)).find((r) => r.id === id);

describe('editing a past workout', () => {
  it('opened and left untouched is not dirty', async () => {
    await show(<WorkoutEdit id="old-w" />);
    expect(screen.getByLabelText('Set 1 weight (kg)').props.value).toBe('100');
    expect(dirty()).toBe(false);
  });

  it('Save keeps a value still being typed (no blur)', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await type('Set 1 weight (kg)', '105');
    await type('Set 1 RPE', '9');
    await act(() => fireEvent.press(screen.getByText('Save')));
    await waitFor(async () =>
      expect(await row('fit_workout_sets', 'old-s1')).toMatchObject({ weight_kg: 105, rpe: 9 }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the routine editor', () => {
  it('opened and left untouched is not dirty', async () => {
    await show(<RoutineEditor id={IDS.routine} folderId={null} />);
    expect(screen.getByLabelText('Routine name').props.value).toBe('Push A');
    expect(dirty()).toBe(false);
  });

  it('Save keeps a rep range and exercise notes still being typed', async () => {
    await show(<RoutineEditor id={IDS.routine} folderId={null} />);
    await type('Set 1 reps to', '6');
    await type('Bench Press (Barbell) notes', 'Pause at the chest');
    await act(() => fireEvent.press(screen.getByText('Save routine')));
    await waitFor(async () => expect(await row('fit_routine_sets', 'rs-b1')).toMatchObject({ reps_max: 6 }));
    expect(await row('fit_routine_exercises', IDS.reBench)).toMatchObject({ notes: 'Pause at the chest' });
  });

  it('Delete removes the rows stored now, a set synced in after opening included', async () => {
    await show(<RoutineEditor id={IDS.routine} folderId={null} />);
    const synced = { ...(await row('fit_routine_sets', 'rs-b3'))!, id: 'rs-b4', position: 3 };
    await act(async () => {
      await p.seed([{ table: 'fit_routine_sets', op: 'upsert', row: synced }]);
      await p.live.load();
    });
    await fireEvent.press(screen.getByText('Delete routine'));
    const actions = screen.getAllByText('Delete routine');
    await act(() => fireEvent.press(actions.at(-1)!));
    await waitFor(async () => expect(await p.rows('fit_routines')).toEqual([]));
    expect(await p.rows('fit_routine_sets')).toEqual([]);
    expect(await p.rows('fit_routine_exercises')).toEqual([]);
  });

  it('lists folders with the same name as distinct actions', async () => {
    await p.seed([
      { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f1', title: 'Upper', position: 0 } },
      { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f2', title: 'Upper', position: 1 } },
    ]);
    await p.live.load();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await show(<RoutineEditor id={IDS.routine} folderId={null} />);
      await fireEvent.press(screen.getByLabelText('Folder: No folder'));
      expect(screen.getAllByText('Upper')).toHaveLength(2);
      expect(error.mock.calls.flat().join(' ')).not.toMatch(/same key/);
      await fireEvent.press(screen.getAllByText('Upper')[1]!);
      expect(screen.getByLabelText('Folder: Upper')).toBeTruthy();
      await act(() => fireEvent.press(screen.getByText('Save routine')));
      await waitFor(async () =>
        expect(await row('fit_routines', IDS.routine)).toMatchObject({ folder_id: 'f2', position: 0 }),
      );
    } finally {
      error.mockRestore();
    }
  });
});
