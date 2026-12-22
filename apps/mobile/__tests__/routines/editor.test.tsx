import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { deleteRoutineWrites, loadRoutine } from '../../src/routines/editor';
import { currentPick, finishPick } from '../../src/exercises/pick';
import { RoutineEditor } from '../../src/routines/ui/routine-editor';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * The routine editor on a real local database. The navigator is a stub whose
 * guard works as the real one: going back with it on asks first.
 */

const mockClosed = jest.fn();
let mockGuard = { on: false, leave: (_: { repeat: () => void }): void => undefined };
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  usePreventRemove: (on: boolean, leave: (e: { repeat: () => void }) => void) => {
    mockGuard = { on, leave };
  },
  useRouter: () => ({
    navigate: () => undefined,
    back: () => (mockGuard.on ? mockGuard.leave({ repeat: mockClosed }) : mockClosed()),
  }),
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
const editPush = () => show(<RoutineEditor id={IDS.routine} folderId={null} />);

let p: WorkoutPhone;
let alert: jest.SpyInstance;
/** What the system's confirmation is answered with. */
let answer: 'cancel' | 'action';
const snap = () => p.live.getSnapshot();
/** Rows arriving by sync while the editor is open. */
const arrive = (writes: LocalWrite[]) =>
  act(async () => {
    await p.seed(writes);
    await p.live.load();
  });

beforeEach(async () => {
  mockClosed.mockClear();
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

/** Types into a field (the first with the label) that keeps focus, the keyboard open: no blur. */
async function type(label: string, text: string) {
  const field = screen.getAllByLabelText(label)[0]!;
  await fireEvent(field, 'focus');
  // The event reaches the form as it does on a phone (the stand-in for it doesn't bubble past components).
  await fireEvent(screen.getByTestId('routine-form'), 'change', { nativeEvent: { text } });
  await fireEvent.changeText(field, text);
}
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => act(() => fireEvent.press(button(name)));
const item = (name: string, i = 0) => screen.getAllByRole('menuitem', { name })[i]!;
const row = async (table: Parameters<WorkoutPhone['rows']>[0], id: string) =>
  (await p.rows(table)).find((r) => r.id === id);
const order = () =>
  screen
    .getAllByLabelText(/ exercise$/)
    .map((v) => String(v.props.accessibilityLabel).replace(/ exercise$/, ''));

it('opened and left untouched, it closes without asking', async () => {
  await editPush();
  expect(screen.getByText('Edit Routine')).toBeTruthy();
  expect(screen.getByLabelText('Name').props.value).toBe('Push A');
  expect(mockGuard.on).toBe(false);
  await press('Cancel');
  expect(alert).not.toHaveBeenCalled();
  expect(mockClosed).toHaveBeenCalledTimes(1);
});

it('Save keeps a rep range and exercise notes still being typed, then closes', async () => {
  await editPush();
  await type('Set 1 reps to', '6');
  await type('Bench Press (Barbell) note', 'Pause at the chest');
  await press('Save');
  await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
  expect(alert).not.toHaveBeenCalled();
  expect(await row('fit_routine_sets', 'rs-b1')).toMatchObject({ reps_max: 6 });
  expect(await row('fit_routine_exercises', IDS.reBench)).toMatchObject({ notes: 'Pause at the chest' });
});

it('Cancel counts a value still being typed as a change, and asks', async () => {
  answer = 'cancel';
  await editPush();
  await type('Set 1 reps to', '6');
  await press('Cancel');
  expect(alert.mock.calls.at(-1)![0]).toBe('Discard Changes?');
  expect(mockClosed).not.toHaveBeenCalled();
  expect(screen.getAllByLabelText('Set 1 reps to')[0]!.props.value).toBe('6');
  answer = 'action';
  await press('Cancel');
  await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
  expect(await row('fit_routine_sets', 'rs-b1')).toMatchObject({ reps_max: 5 });
});

it('closing the sheet by a swipe asks too while a value is being typed', async () => {
  await editPush();
  await type('Set 1 reps to', '6');
  expect(mockGuard.on).toBe(true);
  // Left (blurred), the value is in the draft or refused, so only the draft counts.
  await fireEvent.changeText(screen.getAllByLabelText('Set 1 reps to')[0]!, '5');
  await fireEvent(screen.getByTestId('routine-form'), 'blur');
  expect(mockGuard.on).toBe(false);
});

it('typing a value and putting it back is no change', async () => {
  await editPush();
  await type('Set 1 reps to', '5');
  await press('Cancel');
  expect(alert).not.toHaveBeenCalled();
  expect(mockClosed).toHaveBeenCalledTimes(1);
});

it('saves only what changed', async () => {
  await editPush();
  const write = jest.spyOn(p.store, 'write');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Push 1');
  await press('Save');
  await waitFor(() => expect(mockClosed).toHaveBeenCalled());
  expect(write.mock.calls).toEqual([
    [[{ table: 'fit_routines', op: 'upsert', row: expect.objectContaining({ title: 'Push 1' }) }]],
  ]);
});

it('stays open and says why when it can’t save', async () => {
  await editPush();
  await fireEvent.changeText(screen.getByLabelText('Name'), ' ');
  await press('Save');
  expect(screen.getByRole('alert')).toHaveTextContent('Give the routine a name.');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Push 1');
  jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
  await press('Save');
  expect(await screen.findByText('The disk is full')).toBeTruthy();
  expect(mockClosed).not.toHaveBeenCalled();
  await press('Save');
  await waitFor(() => expect(mockClosed).toHaveBeenCalled());
  expect(snap().routines[0]!.title).toBe('Push 1');
});

it('deleted on another phone meanwhile: says so, and Save brings nothing back', async () => {
  await editPush();
  await type('Set 1 reps to', '6');
  await arrive(deleteRoutineWrites(loadRoutine(snap(), IDS.routine)!));
  expect(screen.getByRole('alert')).toHaveTextContent('This routine was deleted.');
  expect(button('Save').props.accessibilityState ?? { disabled: true }).toMatchObject({ disabled: true });
  await press('Save');
  expect(await p.rows('fit_routines')).toEqual([]);
  expect(await p.rows('fit_routine_sets')).toEqual([]);
  await press('Cancel');
  await waitFor(() => expect(mockClosed).toHaveBeenCalled());
});

it('lists folders with the same name as distinct choices', async () => {
  await p.seed([
    { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f1', title: 'Upper', position: 0 } },
    { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f2', title: 'Upper', position: 1 } },
  ]);
  await p.live.load();
  await editPush();
  expect(screen.getByLabelText('Folder: No Folder')).toBeTruthy();
  await fireEvent.press(item('Upper', 1));
  expect(screen.getByLabelText('Folder: Upper')).toBeTruthy();
  await press('Save');
  await waitFor(async () =>
    expect(await row('fit_routines', IDS.routine)).toMatchObject({ folder_id: 'f2', position: 0 }),
  );
});

it('an exercise’s menu moves it, takes it out of its superset, and removes it', async () => {
  await editPush();
  const [bench, seated, curl] = ['Bench Press (Barbell)', 'Seated Row (Machine)', 'Bicep Curl (Dumbbell)'];
  expect(order()).toEqual([bench, seated, curl]);
  expect(screen.getAllByText('Superset A')).toHaveLength(2);
  expect(item('Move Up').props.accessibilityState.disabled).toBe(true);
  expect(item('Move Down', 2).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(item('Move Down'));
  expect(order()).toEqual([seated, bench, curl]);
  await fireEvent.press(item('Remove from Superset'));
  expect(screen.queryByText('Superset A')).toBeNull();
  await fireEvent.press(item('Superset with Next'));
  expect(screen.getAllByText('Superset A')).toHaveLength(2);
  await fireEvent.press(item('Remove'));
  expect(order()).toEqual([bench, curl]);
  await press('Save');
  await waitFor(() => expect(mockClosed).toHaveBeenCalled());
  expect((await p.rows('fit_routine_exercises')).map((e) => e.id).sort()).toEqual([IDS.reBench, IDS.reCurl]);
  expect((await p.rows('fit_routine_sets')).some((s) => s.id === 'rs-r1')).toBe(false);
});

it('a set’s menu changes its type and deletes it; Add Set copies the last one', async () => {
  await editPush();
  await fireEvent.press(item('Warm-up'));
  await fireEvent.press(item('Delete Set', 1));
  await fireEvent.press(screen.getAllByRole('button', { name: 'Add Set' })[1]!);
  await press('Save');
  await waitFor(() => expect(mockClosed).toHaveBeenCalled());
  expect(await row('fit_routine_sets', 'rs-b1')).toMatchObject({ type: 'warmup' });
  expect(await row('fit_routine_sets', 'rs-b2')).toBeUndefined();
  const rows = (await p.rows('fit_routine_sets')) as { routine_exercise_id: string; weight_kg: number }[];
  expect(rows.filter((s) => s.routine_exercise_id === IDS.reRow).map((s) => s.weight_kg)).toEqual([
    60, 60, 60,
  ]);
});

it('adds, replaces and backs up exercises from the picker', async () => {
  await editPush();
  const pick = (id: string) => act(() => finishPick(id));
  await press('Add Exercise');
  await pick(IDS.plank);
  expect(order().at(-1)).toBe('Plank');
  await fireEvent.press(item('Add Backup Exercise', 3));
  expect(currentPick()).toMatchObject({ title: 'Backup Exercise', exclude: new Set([IDS.plank]) });
  await pick(IDS.bike);
  expect(screen.getByLabelText('Remove backup Cycling')).toBeTruthy();
  await fireEvent.press(item('Replace'));
  expect(currentPick()).toMatchObject({ suggestions: [IDS.incline], exclude: new Set([IDS.bench]) });
  await pick(IDS.incline);
  expect(order()[0]).toBe('Incline Press (Dumbbell)');
  // It was the bench press's backup, so it stops being one.
  expect(screen.queryByLabelText('Remove backup Incline Press (Dumbbell)')).toBeNull();
});

it('an archived exercise keeps its name and columns', async () => {
  await arrive([
    {
      table: 'fit_exercises',
      op: 'upsert',
      row: { ...(await row('fit_exercises', IDS.bench))!, archived: true },
    },
  ]);
  await editPush();
  expect(order()[0]).toBe('Bench Press (Barbell)');
});

it('holds at most 30 exercises and 20 backups', async () => {
  const bench = (await row('fit_routine_exercises', IDS.reBench))!;
  await p.seed([
    {
      table: 'fit_routine_exercises',
      op: 'upsert',
      row: { ...bench, alternates: Array.from({ length: 20 }, (_, i) => `b${i}`) },
    },
    ...Array.from({ length: 27 }, (_, i): LocalWrite => ({
      table: 'fit_routine_exercises',
      op: 'upsert',
      row: { ...bench, id: `more-${i}`, alternates: [], position: 3 + i },
    })),
  ]);
  await p.live.load();
  await editPush();
  expect(button('Add Exercise').props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByText('A routine holds at most 30 exercises.')).toBeTruthy();
  expect(item('Add Backup Exercise').props.accessibilityState.disabled).toBe(true);
});

describe('a new routine', () => {
  const add = () => show(<RoutineEditor id="new" folderId="f1" />);
  beforeEach(async () => {
    await p.seed([
      { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f1', title: 'Upper', position: 0 } },
    ]);
    await p.live.load();
  });

  it('starts in its folder, and is saved there', async () => {
    await add();
    expect(screen.getByText('New Routine')).toBeTruthy();
    expect(screen.getByText('Add the exercises this routine plans.')).toBeTruthy();
    expect(screen.getByLabelText('Folder: Upper')).toBeTruthy();
    expect(mockGuard.on).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Arms');
    expect(mockGuard.on).toBe(true);
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
    expect(await row('fit_routines', 'new')).toMatchObject({ title: 'Arms', folder_id: 'f1', position: 0 });
  });

  it('closes without asking while it’s empty', async () => {
    await add();
    await press('Cancel');
    expect(alert).not.toHaveBeenCalled();
    expect(mockClosed).toHaveBeenCalled();
  });
});
