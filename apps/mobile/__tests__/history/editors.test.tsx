import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { finishPick } from '../../src/exercises/pick';
import { WorkoutEdit } from '../../src/history/ui/workout-edit';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * The past workout's editor on a real local database. The navigator is a stub
 * that closes the screen unless it's guarded, and the live workout is the
 * phone's.
 */

const mockClosed = jest.fn();
const mockGuard: { on: boolean; blocked: (e: { repeat: () => void }) => void } = {
  on: false,
  blocked: () => undefined,
};
const mockBack = () => (mockGuard.on ? mockGuard.blocked({ repeat: mockClosed }) : mockClosed());
const mockRouter = { back: mockBack, navigate: () => undefined };
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  usePreventRemove: (on: boolean, blocked: (e: { repeat: () => void }) => void) =>
    Object.assign(mockGuard, { on, blocked }),
  useRouter: () => mockRouter,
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

let p: WorkoutPhone;
let alert: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;
beforeEach(async () => {
  mockClosed.mockClear();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  p = await workoutPhone(new ManualClock());
  await p.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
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
  await fireEvent.changeText(field, text);
}
const row = async (table: Parameters<WorkoutPhone['rows']>[0], id: string) =>
  (await p.rows(table)).find((r) => r.id === id);

const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })));
const answer = (text: string) =>
  act(async () => alert.mock.calls.at(-1)![2]!.find((b) => b.text === text)!.onPress!());

describe('editing a past workout', () => {
  it('Cancel closes it at once when nothing changed', async () => {
    await show(<WorkoutEdit id="old-w" />);
    expect(screen.getByLabelText('Set 1 weight (kg)').props.value).toBe('100');
    await press('Cancel');
    expect(alert).not.toHaveBeenCalled();
    expect(mockClosed).toHaveBeenCalledTimes(1);
  });

  it('Cancel asks when something changed', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Heavy Push');
    await press('Cancel');
    expect(alert.mock.calls[0]![0]).toBe('Discard Changes?');
    await answer('Cancel');
    expect(mockClosed).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Name').props.value).toBe('Heavy Push');
    await press('Cancel');
    await answer('Discard Changes');
    expect(mockClosed).toHaveBeenCalledTimes(1);
    expect(await row('fit_workouts', 'old-w')).toMatchObject({ title: 'Push A' });
  });

  it('Cancel asks for a value still being typed (no blur)', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await type('Set 1 weight (kg)', '105');
    await press('Cancel');
    expect(alert).toHaveBeenCalledTimes(1);
    expect(mockClosed).not.toHaveBeenCalled();
  });

  it('a changed time counts as a change', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-11-23');
    await press('Cancel');
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('Save keeps a value still being typed (no blur), and closes without asking', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await type('Set 1 weight (kg)', '105');
    await type('Set 1 RPE', '9');
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
    expect(await row('fit_workout_sets', 'old-s1')).toMatchObject({ weight_kg: 105, rpe: 9 });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(alert).not.toHaveBeenCalled();
  });

  it('saves the name, notes and date', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Heavy Push');
    await fireEvent.changeText(screen.getByLabelText('Notes'), 'Slept badly');
    await fireEvent.changeText(screen.getByLabelText('Date'), '2026-11-23');
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
    expect(await row('fit_workouts', 'old-w')).toMatchObject({
      title: 'Heavy Push',
      notes: 'Slept badly',
      local_date: '2026-11-23',
    });
  });

  it('stays open and says why when a time isn’t one, or the write fails', async () => {
    await show(<WorkoutEdit id="old-w" />);
    const end = String(screen.getByLabelText('End').props.value);
    await fireEvent.changeText(screen.getByLabelText('End'), '25:00');
    await press('Save');
    expect(screen.getByRole('alert').props.children).toBe('Enter times as HH:MM (24-hour).');
    await fireEvent.press(screen.getByRole('alert'));
    expect(screen.queryByRole('alert')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('End'), end);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Heavy Push');
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await press('Save');
    expect((await screen.findByRole('alert')).props.children).toBe('The disk is full');
    expect(mockClosed).not.toHaveBeenCalled();
    await press('Save');
    await waitFor(() => expect(mockClosed).toHaveBeenCalledTimes(1));
  });

  it('Add Exercise keeps a value still being typed, and adds the one picked', async () => {
    await show(<WorkoutEdit id="old-w" />);
    await type('Set 1 weight (kg)', '105');
    await press('Add Exercise');
    await act(() => finishPick(IDS.curl));
    expect(screen.getByText('Bicep Curl (Dumbbell)')).toBeTruthy();
    expect(screen.getAllByLabelText('Set 1 weight (kg)')[0]!.props.value).toBe('105');
  });

  it('stops at the limit of exercises', async () => {
    const we = (await row('fit_workout_exercises', 'old-we'))!;
    await p.seed(
      Array.from({ length: 29 }, (_, i) => ({
        table: 'fit_workout_exercises' as const,
        op: 'upsert' as const,
        row: { ...we, id: `more-${i}`, position: i + 1 },
      })),
    );
    await p.live.load();
    await show(<WorkoutEdit id="old-w" />);
    expect(screen.getByRole('button', { name: 'Add Exercise' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByText('A workout holds at most 30 exercises.')).toBeTruthy();
  });

  it('keeps an archived exercise’s own columns', async () => {
    const ex = (await row('fit_exercises', IDS.bench))!;
    await p.seed([
      { table: 'fit_exercises', op: 'upsert', row: { ...ex, type: 'duration', archived: true } },
    ]);
    await p.live.load();
    await show(<WorkoutEdit id="old-w" />);
    expect(screen.getByLabelText('Set 1 time')).toBeTruthy();
    expect(screen.queryByLabelText('Set 1 weight (kg)')).toBeNull();
  });

  describe('deleted on another phone meanwhile', () => {
    const deleted = () =>
      act(async () => {
        await p.seed([{ table: 'fit_workouts', op: 'delete', id: 'old-w' }]);
        await p.live.load();
      });

    it('says so, with Save off', async () => {
      await show(<WorkoutEdit id="old-w" />);
      await type('Set 1 weight (kg)', '105');
      await deleted();
      expect(screen.getByText(/isn’t on this phone any more/)).toBeTruthy();
      const write = jest.spyOn(p.store, 'write');
      await press('Save');
      expect(write).not.toHaveBeenCalled();
      await press('Cancel');
      expect(alert).not.toHaveBeenCalled();
      expect(mockClosed).toHaveBeenCalledTimes(1);
    });

    it('says so when it goes while asking to discard', async () => {
      await show(<WorkoutEdit id="old-w" />);
      await fireEvent.changeText(screen.getByLabelText('Name'), 'Heavy Push');
      await press('Cancel');
      await deleted();
      await answer('Discard Changes');
      expect(screen.getByText(/isn’t on this phone any more/)).toBeTruthy();
    });
  });
});
