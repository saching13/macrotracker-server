import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MeasureEditScreen } from '../../src/measures/ui/measure-edit';
import { MeasuresScreen } from '../../src/measures/ui/measures-screen';
import { ScheduleScreen } from '../../src/routines/ui/schedule-screen';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import type { BodyMeasurementRow } from '../../src/workout/types';
import { NextTargets } from '../../src/workout/ui/summary';
import { WorkoutScreen } from '../../src/workout/ui/workout-screen';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * The schedule and measures screens on a phone with a routine
 * (Push A); the navigator is a stub. Today is Tuesday 2026-12-01.
 */

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();
let mockGuard: { on: boolean; leave: (e: { repeat: () => void }) => void };
jest.mock('expo-router', () => ({
  ...jest.requireActual<object>('../../jest/expo-router-screens'),
  useRouter: () => ({ push: mockPush, back: mockBack, navigate: mockNavigate }),
  useIsFocused: () => true,
  usePreventRemove: (on: boolean, leave: (e: { repeat: () => void }) => void) => {
    mockGuard = { on, leave };
  },
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));

let mockLive: LiveWorkout | null = null;
const mockNoStore = () => () => undefined;
jest.mock('../../src/workout/provider', () => {
  const { useSyncExternalStore } = jest.requireActual<{ useSyncExternalStore: typeof UseStore }>('react');
  return {
    useLiveWorkout: () => {
      const live = mockLive;
      const snap = useSyncExternalStore(live?.subscribe ?? mockNoStore, live?.getSnapshot ?? (() => null));
      return { live, snap };
    },
  };
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: ReactNode) => render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const TUE = '2026-12-01';

let p: WorkoutPhone;
const snap = () => p.live.getSnapshot();
/** An item of the card's menu. */
const day = (name: string) => screen.queryByRole('menuitem', { name });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(`${TUE}T12:00:00`));
});
afterAll(() => jest.restoreAllMocks());
beforeEach(async () => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockNavigate.mockClear();
  p = await workoutPhone(new ManualClock(), { localDate: TUE });
  await p.seed(libraryAndRoutine());
  await p.live.load();
  mockLive = p.live;
});
afterEach(() => p.live.stop());

const weeklyOnTuesday: LocalWrite = {
  table: 'fit_schedule',
  op: 'upsert',
  row: {
    id: 'sched',
    mode: 'weekly',
    week_start: 'mon',
    slots: [{ slot: 2, routine_id: IDS.routine }],
    active: true,
  },
};

describe('Today on the Workout tab', () => {
  it('without a schedule offers to plan one', async () => {
    await show(<WorkoutScreen />);
    await fireEvent.press(screen.getByText('Plan a Schedule'));
    expect(mockPush).toHaveBeenCalledWith('/schedule');
  });

  it('shows today’s session and starts it with its slot', async () => {
    await p.seed([weeklyOnTuesday]);
    await p.live.load();
    await show(<WorkoutScreen />);
    expect(screen.getByText('Today')).toBeTruthy();
    await fireEvent.press(screen.getByText('Start Workout'));
    await flush();
    expect(snap().session!.workout).toMatchObject({ routine_id: IDS.routine, schedule_slot: '2' });
    expect(mockNavigate).toHaveBeenCalledWith('/workout');
    expect(await screen.findByText('Resume')).toBeTruthy();
    await act(async () => {
      await p.live.toggleSet(snap().session!.sets[0]!.id);
      await p.live.finish({ title: 'Push A', notes: null });
    });
    expect(await screen.findByText('Done for Today')).toBeTruthy();
    expect(screen.getByText('Next: Push A, Tue, Dec 8')).toBeTruthy();
  });

  it('moves today’s session to another day', async () => {
    await p.seed([weeklyOnTuesday]);
    await p.live.load();
    await show(<WorkoutScreen />);
    await fireEvent.press(day('Thu, Dec 3')!);
    await flush();
    expect(snap().scheduleMoves).toEqual([{ id: expect.any(String), from_date: TUE, to_date: '2026-12-03' }]);
    expect(await screen.findByText('Rest Day')).toBeTruthy();
    expect(screen.getByText('Next: Push A, Thu, Dec 3')).toBeTruthy();
    expect(screen.getByText('Moved from today')).toBeTruthy();
  });

  it('Start goes to the workout only once it started, else says why on the card', async () => {
    await p.seed([weeklyOnTuesday]);
    await p.live.load();
    await show(<WorkoutScreen />);
    const say = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const start = jest.spyOn(p.live, 'startRoutine');
    start.mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByText('Start Workout'));
    await flush();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(say).toHaveBeenLastCalledWith('Couldn’t Start', 'Try again.');
    start.mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(screen.getByText('Start Workout'));
    await flush();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(say).toHaveBeenLastCalledWith('Couldn’t Start', 'The disk is full');
    say.mockRestore();
    start.mockRestore();
  });

  const weeklyOn = (slot: number): LocalWrite =>
    ({
      ...weeklyOnTuesday,
      row: { ...weeklyOnTuesday.row, slots: [{ slot, routine_id: IDS.routine }] },
    }) as LocalWrite;
  const moveRow = (from_date: string, to_date: string): LocalWrite => ({
    table: 'fit_schedule_moves',
    op: 'upsert',
    row: { id: `m-${from_date}`, from_date, to_date },
  });

  it('weekly: a session moved from a past day can’t be put back (it would be gone)', async () => {
    // Monday's session moved to Wednesday; today is Tuesday.
    await p.seed([weeklyOn(1), moveRow('2026-11-30', '2026-12-02')]);
    await p.live.load();
    await show(<WorkoutScreen />);
    expect(screen.getByText('Next: Push A, tomorrow')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /Put Back/ })).toBeNull();
    expect(day('Thu, Dec 3')).toBeTruthy();
  });

  it('weekly: a session moved from a day still ahead goes back there', async () => {
    // Thursday's session moved to Saturday.
    await p.seed([weeklyOn(4), moveRow('2026-12-03', '2026-12-05')]);
    await p.live.load();
    await show(<WorkoutScreen />);
    // Its planned day is offered once, as putting it back.
    expect(day('Thu, Dec 3')).toBeNull();
    await fireEvent.press(day('Put Back to Thu, Dec 3')!);
    await flush();
    expect(snap().scheduleMoves).toEqual([]);
    expect(await screen.findByText('Next: Push A, Thu, Dec 3')).toBeTruthy();
  });

  it('on a rest day says when the next session is due', async () => {
    await p.seed([
      {
        ...weeklyOnTuesday,
        row: { ...weeklyOnTuesday.row, slots: [{ slot: 4, routine_id: IDS.routine }] },
      } as LocalWrite,
    ]);
    await p.live.load();
    await show(<WorkoutScreen />);
    expect(screen.getByText('Rest Day')).toBeTruthy();
    expect(screen.getByText('Next: Push A, Thu, Dec 3')).toBeTruthy();
  });
});

describe('Schedule editor', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  /** The nth open menu's item with this name (every menu on the sheet is open here). */
  const choose = (name: string, nth: number) =>
    fireEvent.press(screen.getAllByRole('menuitem', { name })[nth]!);
  const settle = () => act(flush);
  const save = async () => {
    await fireEvent.press(button('Save'));
    await settle();
  };
  const routine = (id: string, title: string, position: number): LocalWrite => ({
    table: 'fit_routines',
    op: 'upsert',
    row: { id, folder_id: null, title, notes: null, position },
  });
  /** What another phone did, arriving while the sheet is open. */
  const synced = (writes: LocalWrite[]) =>
    act(async () => {
      await p.seed(writes);
      await p.live.load();
    });
  const rotationOf = (...ids: (string | null)[]): LocalWrite => ({
    table: 'fit_schedule',
    op: 'upsert',
    row: {
      id: 'sched',
      mode: 'rotation',
      week_start: 'mon',
      slots: ids.map((routine_id, slot) => ({ slot, routine_id })),
      active: true,
    },
  });

  it('plans Push A on Mondays and Thursdays and saves it', async () => {
    await show(<ScheduleScreen />);
    const write = jest.spyOn(p.live, 'save');
    expect(screen.getByText('The same routine on the same weekday each week.')).toBeTruthy();
    expect(screen.getByLabelText('Mon: Rest')).toBeTruthy();
    await choose('Push A', 0);
    expect(screen.getByLabelText('Mon: Push A')).toBeTruthy();
    await choose('Push A', 3);
    expect(screen.getByLabelText('Thu: Push A')).toBeTruthy();
    await choose('Sunday', 0);
    expect(screen.getByLabelText('Week Starts On: Sunday')).toBeTruthy();
    // The week now starts with Sunday's row.
    expect(screen.getAllByLabelText(/^(Sun|Mon): /).map((r) => r.props.accessibilityLabel)).toEqual([
      'Sun: Rest',
      'Mon: Push A',
    ]);
    await save();
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(write.mock.calls).toEqual([
      [
        [
          {
            table: 'fit_schedule',
            op: 'upsert',
            row: {
              id: expect.any(String),
              mode: 'weekly',
              week_start: 'sun',
              active: true,
              slots: [
                { slot: 1, routine_id: IDS.routine },
                { slot: 4, routine_id: IDS.routine },
              ],
            },
          },
        ],
      ],
    ]);
    expect(snap().schedule).toMatchObject({ mode: 'weekly', week_start: 'sun', active: true });
  });

  it('builds a rotation, and refuses an empty one', async () => {
    await show(<ScheduleScreen />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Rotation' }));
    expect(screen.getByText(/^Routines in order, one day each/)).toBeTruthy();
    expect(screen.getByText('No days yet. Add the routines in the order you do them.')).toBeTruthy();
    await save();
    expect(screen.getByRole('alert')).toHaveTextContent('Add a day with a routine.');
    expect(mockBack).not.toHaveBeenCalled();
    expect(button('Add Day')).toBeTruthy();
    // Add Day is the last menu.
    await choose('Push A', 0);
    await choose('Rest', 1);
    expect(screen.getByLabelText('Day 1: Push A')).toBeTruthy();
    expect(screen.getByLabelText('Day 2: Rest')).toBeTruthy();
    await save();
    expect(snap().schedule).toMatchObject({
      mode: 'rotation',
      slots: [
        { slot: 0, routine_id: IDS.routine },
        { slot: 1, routine_id: null },
      ],
    });
  });

  it('changes, moves and removes rotation days', async () => {
    await synced([routine('pull', 'Pull A', 1), rotationOf(IDS.routine, 'pull', null)]);
    await show(<ScheduleScreen />);
    const days = () => screen.getAllByLabelText(/^Day \d+: /).map((r) => r.props.accessibilityLabel);
    const off = (name: string) =>
      screen.getAllByRole('menuitem', { name }).map((i) => i.props.accessibilityState.disabled);
    expect(off('Move Up')).toEqual([true, false, false]);
    expect(off('Move Down')).toEqual([false, false, true]);
    await choose('Move Up', 1);
    expect(days()).toEqual(['Day 1: Pull A', 'Day 2: Push A', 'Day 3: Rest']);
    await choose('Move Down', 1);
    expect(days()).toEqual(['Day 1: Pull A', 'Day 2: Rest', 'Day 3: Push A']);
    await choose('Pull A', 2);
    expect(days()).toEqual(['Day 1: Pull A', 'Day 2: Rest', 'Day 3: Pull A']);
    await choose('Remove Day', 0);
    expect(days()).toEqual(['Day 1: Rest', 'Day 2: Pull A']);
    await save();
    expect(snap().schedule).toMatchObject({
      id: 'sched',
      slots: [
        { slot: 0, routine_id: null },
        { slot: 1, routine_id: 'pull' },
      ],
    });
  });

  it('stops adding days at the most a rotation holds', async () => {
    await synced([rotationOf(...Array.from({ length: 64 }, () => IDS.routine))]);
    await show(<ScheduleScreen />);
    expect(button('Add Day')).toBeDisabled();
    // One "Rest" for each day's menu, and none to add.
    expect(screen.getAllByRole('menuitem', { name: 'Rest' })).toHaveLength(64);
  });

  it('switches the schedule off without changing its days', async () => {
    await synced([weeklyOnTuesday]);
    await show(<ScheduleScreen />);
    await fireEvent(screen.getByLabelText('Use This Schedule'), 'valueChange', false);
    await save();
    expect(snap().schedule).toBeNull();
    expect(snap().schedules).toEqual([{ ...weeklyOnTuesday.row, active: false }]);
  });

  it('asks before closing only while something differs from what it opened with', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await show(<ScheduleScreen />);
    expect(mockGuard.on).toBe(false);
    await choose('Push A', 0);
    expect(mockGuard.on).toBe(true);
    await choose('Rest', 0);
    expect(mockGuard.on).toBe(false);
    await choose('Push A', 0);
    await fireEvent.press(button('Cancel'));
    expect(mockBack).toHaveBeenCalledTimes(1);

    const repeat = jest.fn();
    await act(async () => mockGuard.leave({ repeat }));
    expect(alert.mock.calls[0]![0]).toBe('Discard Changes?');
    const answers = alert.mock.calls[0]![2]!;
    await act(async () => answers.find((b) => b.text === 'Cancel')!.onPress!());
    expect(repeat).not.toHaveBeenCalled();
    expect(mockGuard.on).toBe(true);
    await act(async () => mockGuard.leave({ repeat }));
    await act(async () => alert.mock.calls[1]![2]!.find((b) => b.text === 'Discard Changes')!.onPress!());
    expect(repeat).toHaveBeenCalledTimes(1);
    expect(snap().schedules).toEqual([]);
    alert.mockRestore();
  });

  it('a failed save stays open with the reason and the changes', async () => {
    await show(<ScheduleScreen />);
    await choose('Push A', 0);
    const write = jest.spyOn(p.live, 'save').mockRejectedValueOnce(new Error('The disk is full'));
    await save();
    expect(screen.getByRole('alert')).toHaveTextContent('The disk is full');
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Mon: Push A')).toBeTruthy();
    expect(mockGuard.on).toBe(true);
    write.mockRestore();
    await save();
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockGuard.on).toBe(false);
  });

  it('can’t save twice or cancel while saving', async () => {
    await show(<ScheduleScreen />);
    await choose('Push A', 0);
    let done = () => {};
    const write = jest
      .spyOn(p.live, 'save')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (done = resolve)));
    await fireEvent.press(button('Save'));
    expect(button('Save')).toBeDisabled();
    expect(button('Cancel')).toBeDisabled();
    await act(async () => done());
    expect(write).toHaveBeenCalledTimes(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('a routine renamed or deleted by sync while the sheet is open', async () => {
    await synced([weeklyOnTuesday]);
    await show(<ScheduleScreen />);
    await synced([routine(IDS.routine, 'Push Day', 0)]);
    expect(screen.getByLabelText('Tue: Push Day')).toBeTruthy();
    await synced([{ table: 'fit_routines', op: 'delete', id: IDS.routine }]);
    expect(screen.getByLabelText('Tue: A deleted routine')).toBeTruthy();
    expect(mockGuard.on).toBe(false);
    await save();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A routine in the schedule was deleted; pick another or rest.',
    );
    expect(mockBack).not.toHaveBeenCalled();
    expect(snap().schedule).toMatchObject(weeklyOnTuesday.row);
    // Tuesday's rest, then the schedule off: nothing is left to plan.
    await choose('Rest', 1);
    await fireEvent(screen.getByLabelText('Use This Schedule'), 'valueChange', false);
    await save();
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(snap().schedules).toEqual([{ ...weeklyOnTuesday.row, slots: [], active: false }]);
  });

  it('a deleted routine in a rotation can be replaced', async () => {
    await synced([rotationOf('gone', IDS.routine)]);
    await show(<ScheduleScreen />);
    expect(screen.getByLabelText('Day 1: A deleted routine')).toBeTruthy();
    await choose('Push A', 0);
    await save();
    expect(snap().schedule!.slots.map((s) => s.routine_id)).toEqual([IDS.routine, IDS.routine]);
  });

  it('without routines says to make one first', async () => {
    await synced([{ table: 'fit_routines', op: 'delete', id: IDS.routine }]);
    await show(<ScheduleScreen />);
    expect(screen.getByText('Make a routine first: a schedule plans your routines.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'Rotation' }));
    expect(screen.getByText('Make a routine first: a schedule plans your routines.')).toBeTruthy();
  });

  it('can be closed while the phone’s data loads', async () => {
    mockLive = null;
    await show(<ScheduleScreen />);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    await fireEvent.press(button('Cancel'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

const row = (id: string, date: string, over: Partial<BodyMeasurementRow>): LocalWrite => ({
  table: 'fit_body_measurements',
  op: 'upsert',
  row: {
    id,
    date,
    bf_percent: null,
    lean_mass_kg: null,
    neck_cm: null,
    shoulder_cm: null,
    chest_cm: null,
    left_bicep_cm: null,
    right_bicep_cm: null,
    left_forearm_cm: null,
    right_forearm_cm: null,
    abdomen_cm: null,
    waist_cm: null,
    hips_cm: null,
    left_thigh_cm: null,
    right_thigh_cm: null,
    left_calf_cm: null,
    right_calf_cm: null,
    ...over,
  },
});

describe('Measures', () => {
  it('charts the first measured metric, lists history newest first, and says where weight lives', async () => {
    await p.seed([
      row('a', '2026-11-10', { waist_cm: 82 }),
      row('b', '2026-11-30', { waist_cm: 81, bf_percent: 17 }),
    ]);
    await p.live.load();
    await show(<MeasuresScreen />);
    expect(screen.getByLabelText('Latest Body fat: 17%, 2026-11-30')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Metric: Waist'));
    expect(screen.getByLabelText('Latest Waist: 81 cm, 2026-11-30')).toBeTruthy();
    expect(screen.getByLabelText('Waist chart: 2 measurements in range')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Metric: Weight'));
    expect(screen.getByText(/Body weight is logged in MacroTracker/)).toBeTruthy();
    const history = screen.getAllByLabelText(/^Edit the measurement on/);
    expect(history.map((h) => h.props.accessibilityLabel)).toEqual([
      'Edit the measurement on 2026-11-30',
      'Edit the measurement on 2026-11-10',
    ]);
    await fireEvent.press(history[1]!);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/measures/edit', params: { date: '2026-11-10' } });
  });

  it('adds a measurement in inches, and edits and deletes one', async () => {
    await p.seed([
      {
        table: 'fit_settings',
        op: 'upsert',
        row: {
          ...(libraryAndRoutine().find((w) => w.table === 'fit_settings') as { row: object }).row,
          unit_length: 'in',
        },
      },
    ]);
    await p.live.load();
    const first = await show(<MeasureEditScreen date={null} />);
    expect(screen.getByLabelText('Date').props.value).toBe(TUE);
    await fireEvent.press(screen.getByText('Save'));
    expect(screen.getByText('Enter at least one value')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Waist (in)'), '32');
    await fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(mockBack).toHaveBeenCalled();
    expect(snap().measurements).toHaveLength(1);
    expect(snap().measurements[0]!.waist_cm).toBeCloseTo(81.28, 4);
    await first.unmount();

    await show(<MeasureEditScreen date={TUE} />);
    expect(screen.getByLabelText('Waist (in)').props.value).toBe('32');
    await fireEvent.press(screen.getByText('Delete measurement'));
    await fireEvent.press(screen.getAllByText('Delete measurement').at(-1)!);
    await flush();
    expect(snap().measurements).toEqual([]);
  });
});

describe('Measures, one per date', () => {
  const inches = (): LocalWrite => ({
    table: 'fit_settings',
    op: 'upsert',
    row: {
      ...(libraryAndRoutine().find((w) => w.table === 'fit_settings') as { row: object }).row,
      unit_length: 'in',
    },
  });

  it('adding to a date that has one keeps its values for the fields left empty', async () => {
    await p.seed([row('a', TUE, { waist_cm: 82, bf_percent: 17 })]);
    await p.live.load();
    await show(<MeasureEditScreen date={null} />);
    expect(screen.getByText(/That date already has a measurement/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Chest (cm)'), '100');
    await fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(mockBack).toHaveBeenCalled();
    expect(snap().measurements).toEqual([
      expect.objectContaining({ id: 'a', date: TUE, waist_cm: 82, bf_percent: 17, chest_cm: 100 }),
    ]);
  });

  it('editing in inches keeps the fields not touched exactly as stored', async () => {
    await p.seed([inches(), row('a', '2026-11-30', { waist_cm: 81.3, chest_cm: 100 })]);
    await p.live.load();
    await show(<MeasureEditScreen date="2026-11-30" />);
    expect(screen.getByLabelText('Waist (in)').props.value).toBe('32.01');
    await fireEvent.changeText(screen.getByLabelText('Chest (in)'), '40');
    await fireEvent.press(screen.getByText('Save'));
    await flush();
    const [m] = snap().measurements;
    expect(m!.waist_cm).toBe(81.3);
    expect(m!.chest_cm).toBeCloseTo(101.6, 4);
  });

  it('the latest value is the newest up to today, as the chart', async () => {
    await p.seed([row('a', '2026-11-30', { waist_cm: 81 }), row('b', '2026-12-05', { waist_cm: 79 })]);
    await p.live.load();
    await show(<MeasuresScreen />);
    expect(screen.getByLabelText('Latest Waist: 81 cm, 2026-11-30')).toBeTruthy();
  });
});

describe('Finish summary', () => {
  it('lists the next session’s working-set targets and reasons', async () => {
    await show(
      <NextTargets
        unit="kg"
        plan={[
          {
            exerciseId: 'bench',
            title: 'Bench Press',
            sets: [
              { type: 'warmup', weight_kg: 20, reps: 10, reason: 'Routine target' },
              { type: 'normal', weight_kg: 102.5, reps: 5, reason: '+2.5 kg: hit 3×5 last time' },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText('Next time')).toBeTruthy();
    expect(screen.getByText('102.5 kg × 5 · +2.5 kg: hit 3×5 last time')).toBeTruthy();
    expect(screen.queryByText(/20 kg × 10/)).toBeNull();
  });
});
