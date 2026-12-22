import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { deleteRoutineWrites, loadRoutine } from '../../src/routines/editor';
import { MoveRoutineScreen } from '../../src/routines/ui/move-routine';
import { useRoutineMenu } from '../../src/routines/ui/routine-menu';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { WorkoutScreen } from '../../src/workout/ui/workout-screen';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush, back: mockBack, navigate: mockNavigate }),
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

const folder = (id: string, title: string, position: number): LocalWrite => ({
  table: 'fit_routine_folders',
  op: 'upsert',
  row: { id, title, position },
});
const routine = (id: string, title: string, folder_id: string | null, position: number): LocalWrite => ({
  table: 'fit_routines',
  op: 'upsert',
  row: { id, folder_id, title, notes: null, position },
});

let p: WorkoutPhone;
const snap = () => p.live.getSnapshot();
const seed = async (writes: LocalWrite[]) => {
  await p.seed(writes);
  await p.live.load();
};
const folders = () =>
  seed([
    folder('f-push', 'Push', 0),
    folder('f-legs', 'Legs', 1),
    routine(IDS.routine, 'Push A', 'f-push', 0),
    routine('r-push-b', 'Push B', 'f-push', 1),
    routine('r-legs', 'Leg Day', 'f-legs', 0),
    routine('r-lost', 'Lost', 'f-deleted-elsewhere', 0),
  ]);
const item = (name: string, i = 0) => screen.getAllByRole('menuitem', { name })[i]!;
/** Answers the system's confirmation with its action, or its text dialog with `text`. */
const answer = (text?: string) => {
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.at(-1)?.onPress?.());
  jest
    .spyOn(Alert, 'prompt')
    .mockImplementation((_t, _m, buttons) =>
      (buttons as { onPress: (t?: string) => void }[]).at(-1)!.onPress(text),
    );
};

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

it('without folders the routines are one plain list with their exercises', async () => {
  await show(<WorkoutScreen />);
  expect(await screen.findByText('Push A')).toBeTruthy();
  expect(screen.getByText(/^Bench Press \(Barbell\), /)).toBeTruthy();
  expect(screen.queryByText('Not in a Folder')).toBeNull();
});

it('a folder opens and closes in place, and a vanished folder’s routine still shows', async () => {
  await folders();
  await show(<WorkoutScreen />);
  expect(await screen.findByText('Push A')).toBeTruthy(); // the first folder
  expect(screen.queryByText('Leg Day')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Legs, 1 routine'));
  expect(screen.getByText('Leg Day')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Push, 2 routines'));
  expect(screen.queryByText('Push A')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Not in a Folder, 1 routine'));
  expect(screen.getByText('Lost')).toBeTruthy();
});

it('Start starts the routine, and says why when it can’t', async () => {
  await show(<WorkoutScreen />);
  const say = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const start = jest.spyOn(p.live, 'startRoutine').mockRejectedValueOnce(new Error('The disk is full'));
  await fireEvent.press(await screen.findByLabelText('Start Push A'));
  await waitFor(() => expect(say).toHaveBeenCalledWith('Couldn’t Start', 'The disk is full'));
  expect(mockNavigate).not.toHaveBeenCalled();
  start.mockRestore();
  await fireEvent.press(screen.getByLabelText('Start Push A'));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/workout'));
  expect(snap().session!.workout.routine_id).toBe(IDS.routine);
});

it('Start Empty Workout says why when it can’t start', async () => {
  await show(<WorkoutScreen />);
  const say = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
  await fireEvent.press(await screen.findByText('Start Empty Workout'));
  await waitFor(() => expect(say).toHaveBeenCalledWith('Couldn’t Start', 'The disk is full'));
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('during a workout the card resumes it and nothing else can start', async () => {
  await p.live.quickStart();
  await show(<WorkoutScreen />);
  expect((await screen.findByLabelText('Start Push A')).props.accessibilityState).toEqual({ disabled: true });
  expect(screen.queryByText('Start Empty Workout')).toBeNull();
  await fireEvent.press(screen.getByText('Resume'));
  expect(mockNavigate).toHaveBeenCalledWith('/workout');
});

it('a routine opens on a tap; its menu edits, moves and deletes it', async () => {
  answer();
  await folders();
  await show(<WorkoutScreen />);
  await fireEvent.press(await screen.findByRole('button', { name: /^Push A, / }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/routines/[id]', params: { id: IDS.routine } });
  await fireEvent.press(item('Edit'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/routines/[id]/edit', params: { id: IDS.routine } });
  // The folder's own Move Down comes first, then Push A's.
  await fireEvent.press(
    screen
      .getAllByRole('menuitem', { name: 'Move Down' })
      .filter((i) => !i.props.accessibilityState.disabled)[1]!,
  );
  await waitFor(() =>
    expect(
      snap()
        .routines.filter((r) => r.folder_id === 'f-push')
        .map((r) => r.title),
    ).toEqual(['Push B', 'Push A']),
  );
  await fireEvent.press(item('Move to Folder'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/move-routine', params: { id: 'r-push-b' } });
  await fireEvent.press(item('Delete Routine'));
  expect(Alert.alert).toHaveBeenCalledWith(
    'Delete “Push B”?',
    'Workouts done from it are kept.',
    expect.anything(),
    expect.anything(),
  );
  await waitFor(() => expect(snap().routines.map((r) => r.title)).not.toContain('Push B'));
});

it('says why when a change from a menu isn’t saved', async () => {
  answer();
  await show(<WorkoutScreen />);
  await screen.findByText('Push A');
  jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
  await fireEvent.press(item('Delete Routine'));
  await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Couldn’t Save', 'The disk is full'));
  expect(snap().routines).toHaveLength(1);
});

it('a routine’s menu left open while a sync deletes the routine does nothing', async () => {
  const save = jest.fn(async () => true);
  const { result } = await renderHook(() => useRoutineMenu({ live: p.live, save }));
  const items = result.current(IDS.routine);
  await seed(deleteRoutineWrites(loadRoutine(snap(), IDS.routine)!));
  const ask = jest.spyOn(Alert, 'alert');
  for (const key of ['edit', 'folder', 'delete']) items.find((i) => i.key === key)!.onPress!();
  expect(mockPush).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('a folder’s menu renames it, adds a routine, and deletes it but not its routines', async () => {
  answer('Chest');
  await folders();
  await show(<WorkoutScreen />);
  await screen.findByText('Push A');
  await fireEvent.press(item('Rename'));
  await waitFor(() => expect(snap().folders[0]!.title).toBe('Chest'));
  await fireEvent.press(item('New Routine', 1)); // the first is in the toolbar
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/routines/[id]/edit',
    params: { id: expect.any(String), folder: 'f-push' },
  });
  await fireEvent.press(item('Delete Folder'));
  await waitFor(() => expect(snap().folders.map((f) => f.title)).toEqual(['Legs']));
  expect(snap().routines.map((r) => r.title)).toEqual(expect.arrayContaining(['Push A', 'Push B']));
});

it('a change that can’t be saved says so wherever the page is scrolled', async () => {
  await folders();
  await show(<WorkoutScreen />);
  await screen.findByText('Push A');
  const say = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
  await fireEvent.press(
    screen
      .getAllByRole('menuitem', { name: 'Move Down' })
      .filter((i) => !i.props.accessibilityState.disabled)[0]!,
  );
  await waitFor(() => expect(say).toHaveBeenCalledWith('Couldn’t Save', 'The disk is full'));
});

it('deleting the open folder leaves its routines in view', async () => {
  answer();
  await folders();
  await show(<WorkoutScreen />);
  await fireEvent.press(await screen.findByLabelText('Legs, 1 routine'));
  await fireEvent.press(item('Delete Folder'));
  await screen.findByLabelText('Not in a Folder, 3 routines');
  expect(screen.getByText('Push A')).toBeTruthy();
});

it('+ makes a folder and a routine', async () => {
  answer('Arms');
  await show(<WorkoutScreen />);
  await screen.findByText('Push A');
  await fireEvent.press(item('New Folder'));
  await waitFor(() => expect(snap().folders.map((f) => f.title)).toEqual(['Arms']));
  await fireEvent.press(item('New Routine'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/routines/[id]/edit',
    params: { id: expect.any(String) },
  });
});

describe('Move to Folder', () => {
  it('checks the current folder and moves to another', async () => {
    await folders();
    await show(<MoveRoutineScreen id={IDS.routine} />);
    expect(screen.getByLabelText('Push').props.accessibilityState.selected).toBe(true);
    expect(screen.getByLabelText('No Folder').props.accessibilityState.selected).toBe(false);
    await fireEvent.press(screen.getByLabelText('Legs'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(snap().routines.find((r) => r.id === IDS.routine)!.folder_id).toBe('f-legs');
  });

  it('makes a folder and moves into it at once', async () => {
    answer('Best');
    await show(<MoveRoutineScreen id={IDS.routine} />);
    await fireEvent.press(screen.getByText('New Folder'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    const made = snap().folders.find((f) => f.title === 'Best')!;
    expect(snap().routines.find((r) => r.id === IDS.routine)!.folder_id).toBe(made.id);
  });

  it('stays open and says why when the move fails', async () => {
    await folders();
    await show(<MoveRoutineScreen id={IDS.routine} />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(screen.getByLabelText('Legs'));
    expect(await screen.findByText('The disk is full')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});
