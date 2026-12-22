import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert, Dimensions, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ExerciseEdit } from '../../src/exercises/ui/exercise-edit';
import { ExerciseScreen } from '../../src/exercises/ui/exercise-screen';
import { LibraryScreen } from '../../src/exercises/ui/library-screen';
import { StatsSourcesProvider } from '../../src/stats/use-stats';
import type { LocalWrite } from '../../src/sync/types';
import { customExerciseRow } from '../../src/workout/library';
import type { LiveWorkout } from '../../src/workout/live';
import type { CachedCatalogExercise } from '../../src/workout/types';
import { fixtureWrites, input } from '../../test/stats';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * The library, an exercise and the form of your own ones, on a real local
 * database. The navigator is a stub whose guard works as the real one.
 */

const mockPush = jest.fn();
const mockClosed = jest.fn();
let mockGuard = { on: false, leave: (_: { repeat: () => void }): void => undefined };
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  usePreventRemove: (on: boolean, leave: (e: { repeat: () => void }) => void) => {
    mockGuard = { on, leave };
  },
  useRouter: () => ({
    push: mockPush,
    back: () => (mockGuard.on ? mockGuard.leave({ repeat: mockClosed }) : mockClosed()),
  }),
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));
let mockLive: LiveWorkout | null = null;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  const none = () => () => undefined;
  return {
    useLiveWorkout: () => ({
      live: mockLive,
      snap: useSyncExternalStore(mockLive?.subscribe ?? none, mockLive?.getSnapshot ?? (() => null)),
    }),
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactNode) => render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

const catalogExercise = (id: string, title: string): CachedCatalogExercise =>
  ({
    id,
    title,
    type: 'weight_reps',
    equipment: 'barbell',
    primary_muscle: 'hamstrings',
    secondary_muscles: [],
    aliases: [],
    media: [],
  }) as unknown as CachedCatalogExercise;
const CATALOG = {
  version: '1',
  exercises: [catalogExercise('Deadlift', 'Deadlift'), catalogExercise('Squat', 'Back Squat')],
};

let p: WorkoutPhone;
let alert: jest.SpyInstance;
/** What the system's confirmation is answered with. */
let answer: 'cancel' | 'action';
const snap = () => p.live.getSnapshot();
const row = async (id: string) => (await p.rows('fit_exercises')).find((r) => r.id === id);
const arrive = (writes: LocalWrite[]) =>
  act(async () => {
    await p.seed(writes);
    await p.live.load();
  });
const patch = async (id: string, change: object): Promise<LocalWrite> => ({
  table: 'fit_exercises',
  op: 'upsert',
  row: { ...(await row(id))!, ...change },
});

beforeEach(async () => {
  mockPush.mockClear();
  mockClosed.mockClear();
  mockGuard = { on: false, leave: () => undefined };
  answer = 'action';
  alert = jest
    .spyOn(Alert, 'alert')
    .mockImplementation((_t, _m, b) =>
      b?.find((x) => (x.style === 'cancel') === (answer === 'cancel'))?.onPress?.(),
    );
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T12:00:00'));
  p = await workoutPhone(new ManualClock(), { localDate: '2026-12-10' });
  await p.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => act(() => fireEvent.press(button(name)));
const choose = (name: string) => act(() => fireEvent.press(screen.getByRole('menuitem', { name })));
const headings = () => screen.getAllByRole('header').map((h) => h.props.children as string);

describe('the library', () => {
  beforeEach(() => act(() => p.live.setCatalog(CATALOG)));

  it('lists your own exercises first, then all the others, with how often each was done', async () => {
    // Few enough for the list to render at once.
    await arrive([IDS.bike, IDS.plank].map((id) => ({ table: 'fit_exercises', op: 'delete', id })));
    await show(<LibraryScreen />);
    expect(headings()).toEqual(['My Exercises', 'All Exercises']);
    expect(screen.getByText('6 exercises')).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /·/ }).map((r) => String(r.props.accessibilityLabel)),
    ).toEqual([
      'Bench Press (Barbell), Chest · Barbell · 1 session',
      'Bicep Curl (Dumbbell), Biceps · Dumbbell',
      'Incline Press (Dumbbell), Chest · Dumbbell',
      'Seated Row (Machine), Upper Back · Machine',
      'Back Squat, Hamstrings · Barbell',
      'Deadlift, Hamstrings · Barbell',
    ]);
    await press(/^Deadlift/);
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/exercises/[id]', params: { id: 'Deadlift' } });
    await press('New Exercise');
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/exercises/[id]/edit', params: { id: 'new' } });
    await press('Settings');
    expect(mockPush).toHaveBeenLastCalledWith('/settings');
  });

  it('searches, and filters from a menu that says when a filter is on', async () => {
    await show(<LibraryScreen />);
    await fireEvent.changeText(screen.getByLabelText('Search Exercises'), 'press');
    expect(screen.getByText('2 exercises')).toBeTruthy();
    expect(headings()).toEqual(['My Exercises']);
    await fireEvent.changeText(screen.getByLabelText('Search Exercises'), '');

    expect(screen.getByLabelText('Filter')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Clear Filters' })).toBeNull();
    await choose('Chest');
    await choose('Barbell');
    expect(screen.getByText('1 exercise · Chest · Barbell')).toBeTruthy();
    expect(screen.getByLabelText('Filter, on')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Chest' }).props.accessibilityState.checked).toBe(true);
    await choose('Weight and Time');
    expect(screen.getByText('No exercises match.')).toBeTruthy();
    await choose('Clear Filters');
    expect(screen.getByText('8 exercises')).toBeTruthy();
    expect(screen.getByLabelText('Filter')).toBeTruthy();
    await choose('Chest');
    await choose('All Muscles');
    expect(screen.getByText('8 exercises')).toBeTruthy();
  });

  it('Archived lists only the archived ones, and restores them', async () => {
    await arrive([await patch(IDS.curl, { archived: true })]);
    await show(<LibraryScreen />);
    expect(screen.queryByRole('button', { name: /^Bicep Curl/ })).toBeNull();
    await choose('Archived');
    expect(headings()).toEqual(['Archived']);
    expect(screen.getByRole('button', { name: /^Bicep Curl/ })).toBeTruthy();
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await press('Restore Bicep Curl (Dumbbell)');
    await waitFor(() => expect(alert.mock.calls.at(-1)![1]).toBe('The disk is full'));
    expect(snap().library.has(IDS.curl)).toBe(false);
    await press('Restore Bicep Curl (Dumbbell)');
    await waitFor(() => expect(snap().library.has(IDS.curl)).toBe(true));
    expect(screen.getByText('No archived exercises.')).toBeTruthy();
    await choose('Clear Filters');
    expect(screen.getByText('8 exercises')).toBeTruthy();
  });
});

it('without the catalog, the library says why it’s short, and still has your own', async () => {
  await show(<LibraryScreen />);
  expect(screen.getByText(/catalog downloads the first time the phone is online/)).toBeTruthy();
  expect(headings()).toEqual(['My Exercises']);
});

it('the library has its buttons, and no list, while the data loads', async () => {
  mockLive = null;
  await show(<LibraryScreen />);
  expect(button('Settings')).toBeTruthy();
  expect(screen.getByLabelText('Loading')).toBeTruthy();
});

describe('an exercise', () => {
  const golden = async () => {
    p.live.stop();
    p = await workoutPhone(new ManualClock(), { localDate: '2026-12-10' });
    await p.seed(fixtureWrites());
    await p.live.load();
    mockLive = p.live;
  };

  it('shows records, set records, history, and strength level once the sources are there', async () => {
    await golden();
    await show(
      <StatsSourcesProvider sources={{ bodyWeights: input.body_weights, profile: input.profile }}>
        <ExerciseScreen id="bench" />
      </StatsSourcesProvider>,
    );
    expect(headings()).toEqual([
      'Bench Press (Barbell)',
      'Personal Records',
      'Set Records',
      'Strength Level',
      'History',
    ]);
    expect(button(/^Best 1RM: /)).toBeTruthy();
    expect(screen.getByText(/× body weight$/)).toBeTruthy();
    await press(/^Heaviest weight: /);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/workouts/[id]', params: { id: expect.any(String) } });
  });

  it('says why strength level is unavailable without the profile', async () => {
    await golden();
    await show(<ExerciseScreen id="squat" />);
    expect(screen.getByText(/MacroTracker profile/)).toBeTruthy();
  });

  it('a session’s sets are read out, and it opens its workout', async () => {
    await show(<ExerciseScreen id={IDS.bench} />);
    await press(/^Push A, Tue, Nov 24, W 20 kg × 10, 1 100 kg × 5, 2 100 kg × 5, F 90 kg × 8/);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/workouts/[id]', params: { id: 'old-w' } });
  });

  it('one never done says so', async () => {
    await show(<ExerciseScreen id={IDS.plank} />);
    expect(screen.getByText('Abdominals · No Equipment · 0 sessions')).toBeTruthy();
    expect(screen.getByText(/^No records yet/)).toBeTruthy();
    expect(screen.getByText('Not done yet.')).toBeTruthy();
  });

  it('your own can be edited, and archived after asking; its history stays', async () => {
    await show(<ExerciseScreen id={IDS.bench} />);
    await choose('Edit');
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/exercises/[id]/edit', params: { id: IDS.bench } });
    answer = 'cancel';
    await choose('Archive');
    expect(alert.mock.calls.at(-1)![0]).toBe('Archive Bench Press (Barbell)?');
    expect(snap().library.has(IDS.bench)).toBe(true);
    answer = 'action';
    await choose('Archive');
    await waitFor(() => expect(snap().library.has(IDS.bench)).toBe(false));
    expect(screen.getByText('Bench Press (Barbell)')).toBeTruthy();
    expect(button(/^Push A/)).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).toBeNull();
    await press('Restore Exercise');
    await waitFor(() => expect(snap().library.has(IDS.bench)).toBe(true));
  });

  it('says why when archiving fails', async () => {
    await show(<ExerciseScreen id={IDS.bench} />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await choose('Archive');
    await waitFor(() => expect(alert.mock.calls.at(-1)![1]).toBe('The disk is full'));
    expect(snap().library.has(IDS.bench)).toBe(true);
  });

  it('a catalog one can’t be edited or archived, not even with a note of yours on it', async () => {
    await act(() => p.live.setCatalog(CATALOG));
    await act(() => p.live.setPinnedNote('Deadlift', 'Hook grip'));
    await show(<ExerciseScreen id="Deadlift" />);
    expect(screen.queryAllByRole('menuitem')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Restore Exercise' })).toBeNull();
    // Archived through the API: it can come back.
    await arrive([await patch('Deadlift', { archived: true })]);
    await press('Restore Exercise');
    await waitFor(() => expect(snap().library.has('Deadlift')).toBe(true));
    expect(await row('Deadlift')).toMatchObject({ pinned_note: 'Hook grip', archived: false });
  });

  it('one that isn’t on this phone says so', async () => {
    await show(<ExerciseScreen id="gone" />);
    expect(screen.getByText(/isn’t on this phone/)).toBeTruthy();
    expect(screen.queryByText('Personal Records')).toBeNull();
  });
});

describe('the form', () => {
  const name = () => screen.getByLabelText('Name');

  it('makes an exercise', async () => {
    await show(<ExerciseEdit id="new" />);
    expect(screen.getByText('New Exercise')).toBeTruthy();
    expect(name().props.maxLength).toBe(200);
    expect(mockGuard.on).toBe(false);
    await press('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('Give the exercise a name.');
    await fireEvent.changeText(name(), ' Zercher Squat ');
    expect(mockGuard.on).toBe(true);
    await choose('Quadriceps');
    await choose('Reps Only');
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await press('Save');
    expect(await screen.findByText('The disk is full')).toBeTruthy();
    expect(name().props.value).toBe(' Zercher Squat ');
    expect(mockClosed).not.toHaveBeenCalled();
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
    expect(alert).not.toHaveBeenCalled();
    expect((await p.rows('fit_exercises')).filter((r) => r.title === 'Zercher Squat')).toEqual([
      expect.objectContaining({
        type: 'reps_only',
        equipment: 'barbell',
        primary_muscle: 'quadriceps',
        source: 'custom',
        archived: false,
      }),
    ]);
  });

  it('edits one, keeping what else its row holds, even if that changed meanwhile', async () => {
    await show(<ExerciseEdit id={IDS.plank} />);
    expect(screen.getByText('Edit Exercise')).toBeTruthy();
    expect(name().props.value).toBe('Plank');
    await fireEvent.changeText(name(), 'Long Plank');
    await choose('Bodyweight Reps');
    await arrive([await patch(IDS.plank, { pinned_note: 'Elbows in', equipment: 'other' })]);
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
    expect(await row(IDS.plank)).toMatchObject({
      title: 'Long Plank',
      type: 'bodyweight_reps',
      pinned_note: 'Elbows in',
      equipment: 'other',
    });
  });

  it('how it’s logged is fixed once a set exists, and says why', async () => {
    await show(<ExerciseEdit id={IDS.bench} />);
    expect(screen.getByLabelText('How It’s Logged: Weight and Reps')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Reps Only' })).toBeNull();
    expect(screen.getByText(/would lose their numbers/)).toBeTruthy();
  });

  it('a set that arrives while it’s open fixes how it’s logged too', async () => {
    await p.seed(
      lastWeeksBench()
        .filter((w) => w.table === 'fit_workout_sets')
        .map(
          (w) =>
            ({
              table: w.table,
              op: 'delete',
              id: (w as unknown as { row: { id: string } }).row.id,
            }) as LocalWrite,
        ),
    );
    await p.live.load();
    await show(<ExerciseEdit id={IDS.bench} />);
    await choose('Reps Only');
    await arrive(lastWeeksBench());
    expect(screen.getByLabelText('How It’s Logged: Weight and Reps')).toBeTruthy();
    await fireEvent.changeText(name(), 'Bench');
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalled());
    expect(await row(IDS.bench)).toMatchObject({ title: 'Bench', type: 'weight_reps' });
    // Past workouts keep the name they were logged with.
    expect(snap().past.exercises[0]!.exercise_title).toBe('Bench Press (Barbell)');
  });

  it('Cancel asks once something changed', async () => {
    await show(<ExerciseEdit id={IDS.plank} />);
    await press('Cancel');
    expect(mockClosed).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(name(), 'Long Plank');
    answer = 'cancel';
    await press('Cancel');
    expect(alert.mock.calls.at(-1)![0]).toBe('Discard Changes?');
    expect(mockClosed).toHaveBeenCalledTimes(1);
  });

  it('deleted on another phone meanwhile: says so, and Save brings nothing back', async () => {
    await show(<ExerciseEdit id={IDS.plank} />);
    await fireEvent.changeText(name(), 'Long Plank');
    await arrive([{ table: 'fit_exercises', op: 'delete', id: IDS.plank }]);
    expect(screen.getByRole('alert')).toHaveTextContent('This exercise was deleted.');
    await press('Save');
    expect(await row(IDS.plank)).toBeUndefined();
  });

  it('a link to a catalog exercise’s form, or a missing one’s, explains itself', async () => {
    await act(() => p.live.setCatalog(CATALOG));
    const view = await show(<ExerciseEdit id="Deadlift" />);
    expect(screen.getByText(/Only your own exercises can be edited/)).toBeTruthy();
    await view.unmount();
    await show(<ExerciseEdit id="gone" />);
    expect(screen.getByText(/isn’t on this phone/)).toBeTruthy();
    await press('Cancel');
    expect(mockClosed).toHaveBeenCalled();
  });
});

it('at the largest text, Restore goes under its exercise', async () => {
  Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 3 } });
  await p.seed([
    {
      table: 'fit_exercises',
      op: 'upsert',
      row: {
        ...customExerciseRow('old', {
          title: 'Old One',
          type: 'reps_only',
          equipment: 'none',
          primary_muscle: 'chest',
        }),
        archived: true,
      },
    },
  ]);
  await p.live.load();
  await show(<LibraryScreen />);
  await choose('Archived');
  const card = screen.getByTestId('archived-old');
  expect(card).toHaveStyle({ flexDirection: 'column' });
  expect(within(card).getByRole('button', { name: 'Restore Old One' })).toBeTruthy();
});

it('the keyboard comes up for a new exercise once its sheet has opened, and not for an edit', async () => {
  const { finishOpening } = jest.requireMock<{ finishOpening: () => void }>('expo-router');
  const focus = jest.spyOn(TextInput.prototype, 'focus');
  await show(<ExerciseEdit id="new" />);
  expect(screen.getByLabelText('Name').props.autoFocus).toBeFalsy();
  expect(focus).not.toHaveBeenCalled();
  await act(async () => finishOpening());
  expect(focus).toHaveBeenCalledTimes(1);
  focus.mockRestore();
});
