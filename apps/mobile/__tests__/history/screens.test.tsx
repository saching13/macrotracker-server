import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CalendarScreen } from '../../src/history/ui/calendar-screen';
import { HistoryScreen } from '../../src/history/ui/history-screen';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import { ManualClock } from '../../test/timers';
import { lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/* History and the calendar on a real local database; the navigator is a stub. */

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush }),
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

const legs: LocalWrite = {
  table: 'fit_workouts',
  op: 'upsert',
  row: {
    id: 'legs-w',
    routine_id: null,
    schedule_slot: null,
    title: 'Legs',
    notes: null,
    started_at: '2026-12-01T08:00:00.000Z',
    ended_at: '2026-12-01T08:30:00.000Z',
    local_date: '2026-12-01',
  },
};

let p: WorkoutPhone;
let alert: jest.SpyInstance<void, Parameters<typeof Alert.alert>>;
/** Taps a button of the confirmation that's up. */
const answer = (text: string) =>
  act(async () => alert.mock.calls.at(-1)![2]!.find((b) => b.text === text)!.onPress!());
beforeEach(async () => {
  mockPush.mockClear();
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T12:00:00.000Z'));
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  p = await workoutPhone(new ManualClock());
  await p.seed([...libraryAndRoutine(), ...lastWeeksBench(), legs]);
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => {
  p.live.stop();
  jest.restoreAllMocks();
});

describe('History', () => {
  it('lists workouts by week, newest first, and opens one', async () => {
    await show(<HistoryScreen />);
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['This week', 'Last week']);
    expect(screen.getByText('Tue, Dec 1 · 30:00 · 0 kg')).toBeTruthy();
    expect(screen.getByText(/^Tue, Nov 24 · 1:00:00 · /)).toBeTruthy();
    expect(screen.getByText('Bench Press (Barbell)')).toBeTruthy();
    await fireEvent.press(screen.getByText('Push A'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/workouts/[id]', params: { id: 'old-w' } });
  });

  it('asks before deleting, and keeps the workout on Cancel', async () => {
    await show(<HistoryScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Push A' }));
    expect(alert.mock.calls[0]![0]).toBe('Delete “Push A”?');
    await answer('Cancel');
    expect(screen.getByText('Push A')).toBeTruthy();
    expect(await p.rows('fit_workout_sets')).toHaveLength(4);
  });

  it('deletes the rows stored now, a set synced in while it asked included', async () => {
    await show(<HistoryScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Push A' }));
    const set = (await p.rows('fit_workout_sets')).find((s) => s.id === 'old-s3')!;
    await act(async () => {
      await p.seed([{ table: 'fit_workout_sets', op: 'upsert', row: { ...set, id: 'old-s4', position: 4 } }]);
      await p.live.load();
    });
    await answer('Delete');
    await waitFor(() => expect(screen.queryByText('Push A')).toBeNull());
    expect(screen.queryByText('Last week')).toBeNull();
    expect((await p.rows('fit_workouts')).map((w) => w.id)).toEqual(['legs-w']);
    expect(await p.rows('fit_workout_exercises')).toEqual([]);
    expect(await p.rows('fit_workout_sets')).toEqual([]);
  });

  it('writes nothing when the workout went while it asked', async () => {
    await show(<HistoryScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Legs' }));
    await act(async () => {
      await p.seed([{ table: 'fit_workouts', op: 'delete', id: 'legs-w' }]);
      await p.live.load();
    });
    const write = jest.spyOn(p.store, 'write');
    await answer('Delete');
    expect(write).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why above the list when deleting fails', async () => {
    await show(<HistoryScreen />);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Push A' }));
    await answer('Delete');
    expect((await screen.findByRole('alert')).props.children).toBe('The disk is full');
    expect(screen.getByText('Push A')).toBeTruthy();
  });

  it('says so when there are no workouts', async () => {
    await p.seed([
      ...(await p.rows('fit_workouts')).map((w): LocalWrite => ({
        table: 'fit_workouts',
        op: 'delete',
        id: String(w.id),
      })),
    ]);
    await p.live.load();
    await show(<HistoryScreen />);
    expect(screen.getByText('No workouts yet.')).toBeTruthy();
  });
});

describe('the calendar', () => {
  it('shows the streaks, and a day’s workouts when it’s tapped', async () => {
    await show(<CalendarScreen />);
    expect(screen.getByRole('header', { name: 'December 2026' })).toBeTruthy();
    expect(screen.getByLabelText('Streak: 2 weeks')).toBeTruthy();
    expect(screen.getByLabelText('Longest Streak: 2 weeks')).toBeTruthy();
    expect(screen.getByLabelText('Days Trained: 1 day')).toBeTruthy();
    expect(screen.queryByText('Legs')).toBeNull();
    await fireEvent.press(screen.getByLabelText('2026-12-01: 1 workout'));
    expect(screen.getByRole('header', { name: 'Tue, Dec 1' })).toBeTruthy();
    await fireEvent.press(screen.getByText('Legs'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/workouts/[id]', params: { id: 'legs-w' } });
    await fireEvent.press(screen.getByLabelText('2026-12-02: no workout'));
    expect(screen.getByText('No workout this day.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('2026-12-02: no workout'));
    expect(screen.queryByText('No workout this day.')).toBeNull();
  });

  it('steps between months', async () => {
    await show(<CalendarScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('header', { name: 'November 2026' })).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('2026-11-24: 1 workout'));
    expect(screen.getByText('Push A')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('header', { name: 'December 2026' })).toBeTruthy();
    expect(screen.queryByText('Push A')).toBeNull();
  });

  it('deletes a day’s workout, and says why when it can’t', async () => {
    await show(<CalendarScreen />);
    await fireEvent.press(screen.getByLabelText('2026-12-01: 1 workout'));
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Legs' }));
    await answer('Delete');
    expect((await screen.findByRole('alert')).props.children).toBe('The disk is full');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Legs' }));
    await answer('Delete');
    expect(await screen.findByText('No workout this day.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
