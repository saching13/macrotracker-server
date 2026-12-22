import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { router, Stack } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import type { useSyncExternalStore as UseStore } from 'react';
import { Alert, type Pressable as P, type Text as T, type TextInput as I } from 'react-native';
import ExerciseEditRoute from '../../app/exercises/[id]/edit';
import { type PickRequest, usePickExercise } from '../../src/exercises/pick';
import { PickExerciseScreen } from '../../src/exercises/ui/pick-exercise-screen';
import { RoutineEditor } from '../../src/routines/ui/routine-editor';
import { customExerciseRow } from '../../src/workout/library';
import type { LiveWorkout } from '../../src/workout/live';
import { exercisesOf } from '../../src/workout/session';
import { LiveScreen } from '../../src/workout/ui/live-screen';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* Picking an exercise in the real navigator: over what it opens, what closes, and who hears of it. */

jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => undefined }));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));
// The bar's buttons and search field are native views; stand-ins render them in the screen.
jest.mock('@macrotracker/native-ui', () => {
  const { Pressable, Text, TextInput } = jest.requireActual<{
    Pressable: typeof P;
    Text: typeof T;
    TextInput: typeof I;
  }>('react-native');
  return {
    ...jest.requireActual<object>('@macrotracker/native-ui'),
    HeaderActions: ({ actions }: { actions: { label: string; disabled?: boolean; onPress: () => void }[] }) =>
      actions.map((a) => (
        <Pressable
          key={a.label}
          accessibilityRole="button"
          accessibilityLabel={a.label}
          disabled={a.disabled}
          onPress={a.onPress}
        >
          <Text>{a.label}</Text>
        </Pressable>
      )),
    SearchField: ({ placeholder, onChange }: { placeholder: string; onChange: (t: string) => void }) => (
      <TextInput accessibilityLabel={placeholder} onChangeText={onChange} />
    ),
  };
});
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

let p: WorkoutPhone;
let open: (r: PickRequest) => void;
function Home() {
  open = usePickExercise();
  return null;
}
const start = (initialUrl = '/') =>
  renderRouter(
    {
      _layout: () => <Stack />,
      index: Home,
      workout: LiveScreen,
      routine: () => <RoutineEditor id={IDS.routine} folderId={null} />,
      'pick-exercise': PickExerciseScreen,
      'exercises/[id]/edit': ExerciseEditRoute,
    },
    { initialUrl },
  );
const onPick = jest.fn();
beforeEach(async () => {
  onPick.mockClear();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-01' });
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

const last = (name: string | RegExp) => screen.getAllByRole('button', { name }).at(-1)!;
const press = (name: string | RegExp) => fireEvent.press(last(name));
const ask = (r: Partial<PickRequest> = {}) => act(async () => open({ title: 'Swap Exercise', onPick, ...r }));

it('shows suggestions first and leaves out the excluded, then picks once and closes', async () => {
  await start();
  await ask({ suggestions: [IDS.row, 'gone'], exclude: new Set([IDS.bench]) });
  expect(screen).toHavePathname('/pick-exercise');
  const rows = screen
    .getAllByRole('button', { name: /·/ })
    .map((r) => String(r.props.accessibilityLabel).split(',')[0]);
  expect(rows).toEqual([
    'Seated Row (Machine)',
    'Bicep Curl (Dumbbell)',
    'Cycling',
    'Incline Press (Dumbbell)',
    'Plank',
  ]);
  expect(screen.getByText('Suggested')).toBeTruthy();
  const plank = last(/^Plank/);
  await act(async () => {
    // Both before the list is gone.
    plank.props.onClick({ stopPropagation: () => undefined });
    plank.props.onClick({ stopPropagation: () => undefined });
  });
  expect(onPick.mock.calls).toEqual([[IDS.plank]]);
  expect(screen).toHavePathname('/');
});

it('says why the list is short without the catalog, and hides cardio when that’s off', async () => {
  const settings = (await p.rows('fit_settings'))[0]!;
  await p.seed([{ table: 'fit_settings', op: 'upsert', row: { ...settings, modules: { cardio: false } } }]);
  await p.live.load();
  await start();
  await ask();
  expect(screen.getByText(/catalog downloads the first time/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Cycling/ })).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Search Exercises'), 'zzz');
  expect(screen.getByText('No exercises match.')).toBeTruthy();
  expect(last('New Exercise')).toBeTruthy();
});

it('a double tap that asks twice still picks, once', async () => {
  await start();
  await ask();
  await ask();
  const rows = screen.getAllByRole('button', { name: /^Plank/ });
  await fireEvent.press(rows[0]!);
  await fireEvent.press(rows[0]!);
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(onPick).toHaveBeenCalledWith(IDS.plank);
});

it('a backup is offered even when its kind of exercise is off', async () => {
  const settings = (await p.rows('fit_settings'))[0]!;
  await p.seed([
    { table: 'fit_settings', op: 'upsert', row: { ...settings, modules: { cardio: false } } },
    {
      table: 'fit_exercises',
      op: 'upsert',
      row: {
        ...customExerciseRow('row-1', {
          title: 'Rowing',
          type: 'distance_duration',
          equipment: 'machine',
          primary_muscle: 'lats',
        }),
      },
    },
  ]);
  await p.live.load();
  await start();
  await ask({ suggestions: ['row-1'] });
  expect(screen.getByRole('button', { name: /^Rowing/ })).toBeTruthy();
});

it('canceling picks nothing, and a later link to the picker doesn’t reach the old request', async () => {
  await start();
  await ask();
  await press('Cancel');
  expect(screen).toHavePathname('/');
  await act(async () => router.push('/pick-exercise'));
  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(onPick).not.toHaveBeenCalled();
});

it('opened by a link with nothing under it, it goes to the first tab', async () => {
  await start('/pick-exercise');
  await waitFor(() => expect(screen).toHavePathname('/'));
});

it('New Exercise makes one and picks it, closing both sheets', async () => {
  await start();
  await ask();
  await press('New Exercise');
  expect(screen).toHavePathname('/exercises/new/edit');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Zercher Squat');
  await press('Save');
  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(p.live.getSnapshot().library.get(onPick.mock.calls[0]![0] as string)!.title).toBe('Zercher Squat');
});

it('leaving New Exercise goes back to the picker, which still picks', async () => {
  await start();
  await ask();
  await press('New Exercise');
  await press('Cancel');
  expect(screen).toHavePathname('/pick-exercise');
  await press(/^Plank/);
  expect(onPick).toHaveBeenCalledWith(IDS.plank);
});

it('swaps in the live workout, saving what’s being typed, and returns to it', async () => {
  await p.live.startRoutine(IDS.routine);
  await start();
  await act(async () => router.push('/workout'));
  const weight = screen.getAllByLabelText(/^Set 1 weight/)[1]!;
  await fireEvent.changeText(weight, '42.5');
  await fireEvent.press(screen.getAllByRole('menuitem', { name: 'Swap' })[0]!);
  expect(screen).toHavePathname('/pick-exercise');
  expect(screen.getByText('Suggested')).toBeTruthy();
  expect(p.live.getSnapshot().session!.sets.some((s) => s.weight_kg === 42.5)).toBe(true);
  await press(/^Incline Press/);
  expect(screen).toHavePathname('/workout');
  await waitFor(() =>
    expect(exercisesOf(p.live.getSnapshot().session!)[0]).toMatchObject({
      exercise_id: IDS.incline,
      substituted_for: IDS.bench,
    }),
  );
  await press('Add Exercise');
  await press(/^Plank/);
  await waitFor(() => expect(exercisesOf(p.live.getSnapshot().session!)).toHaveLength(4));
});

it('a workout ended on another phone while picking: nothing breaks, and it closes after', async () => {
  await p.live.quickStart();
  await start();
  await act(async () => router.push('/workout'));
  await press('Add Exercise');
  await act(() => p.live.discard());
  expect(screen).toHavePathname('/pick-exercise');
  await press(/^Plank/);
  await waitFor(() => expect(screen).toHavePathname('/'));
});

it('works from an editor’s sheet, whose draft and unsaved changes stay', async () => {
  await start();
  await act(async () => router.push('/routine'));
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Push 1');
  await press('Add Exercise');
  await press('Cancel');
  expect(screen).toHavePathname('/routine');
  expect(screen.getByLabelText('Name').props.value).toBe('Push 1');
  await press('Add Exercise');
  await press(/^Plank/);
  expect(screen).toHavePathname('/routine');
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Plank exercise')).toBeTruthy();
  expect(screen.getByLabelText('Name').props.value).toBe('Push 1');
});
