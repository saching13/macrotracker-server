import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode, useSyncExternalStore as UseStore } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MeasureEditScreen } from '../../src/measures/ui/measure-edit';
import { MeasuresScreen } from '../../src/measures/ui/measures-screen';
import { ScheduleScreen } from '../../src/routines/ui/schedule-screen';
import { GymEditScreen } from '../../src/settings/gym-edit';
import { GymsScreen } from '../../src/settings/gyms-screen';
import { SettingsScreen } from '../../src/settings/settings-screen';
import type { LocalWrite } from '../../src/sync/types';
import type { LiveWorkout } from '../../src/workout/live';
import type { BodyMeasurementRow } from '../../src/workout/types';
import { NextTargets } from '../../src/workout/ui/summary';
import { TodayScreen } from '../../src/workout/ui/today-screen';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

/*
 * The schedule, settings and measures screens on a phone with a routine
 * (Push A); the navigator is a stub. Today is Tuesday 2026-12-01.
 */

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, back: mockBack, navigate: mockNavigate }),
  useIsFocused: () => true,
}));
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID(),
}));

const mockSignOut = jest.fn(() => Promise.resolve());
jest.mock('../../src/session', () => ({
  useSession: () => ({ serverUrl: 'http://100.64.0.7:8080', email: 'me@example.com', signOut: mockSignOut }),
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
const TUE = '2026-12-01';

let p: WorkoutPhone;
const snap = () => p.live.getSnapshot();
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

describe('Today', () => {
  it('without a schedule offers to plan one', async () => {
    await show(<TodayScreen />);
    await fireEvent.press(screen.getByText('Plan a weekly schedule or rotation'));
    expect(mockPush).toHaveBeenCalledWith('/schedule');
  });

  it('shows today’s session and starts it with its slot', async () => {
    await p.seed([weeklyOnTuesday]);
    await p.live.load();
    await show(<TodayScreen />);
    expect(screen.getByText('TODAY’S SESSION')).toBeTruthy();
    await fireEvent.press(screen.getByText('Start Push A'));
    await flush();
    expect(snap().session!.workout).toMatchObject({ routine_id: IDS.routine, schedule_slot: '2' });
    expect(mockNavigate).toHaveBeenCalledWith('/workout');
    expect(await screen.findByText('DONE FOR TODAY')).toBeTruthy();
    expect(screen.getByText('Next: Push A, Tue, Dec 8')).toBeTruthy();
  });

  it('moves today’s session to another day', async () => {
    await p.seed([weeklyOnTuesday]);
    await p.live.load();
    await show(<TodayScreen />);
    await fireEvent.press(screen.getByText('Move'));
    await fireEvent.press(screen.getByText('Thu, Dec 3'));
    await flush();
    expect(snap().scheduleMoves).toEqual([{ id: expect.any(String), from_date: TUE, to_date: '2026-12-03' }]);
    expect(await screen.findByText('REST DAY')).toBeTruthy();
    expect(screen.getByText('Next: Push A, Thu, Dec 3')).toBeTruthy();
    expect(screen.getByText('Moved from today')).toBeTruthy();
  });

  it('Start goes to the workout only once it started, else says why on the card', async () => {
    await p.seed([weeklyOnTuesday]);
    await p.live.load();
    await show(<TodayScreen />);
    const start = jest.spyOn(p.live, 'startRoutine');
    start.mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByText('Start Push A'));
    await flush();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('Couldn’t start the workout.')).toBeTruthy();
    start.mockRejectedValueOnce(new Error('The disk is full'));
    await fireEvent.press(screen.getByText('Start Push A'));
    await flush();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('The disk is full')).toBeTruthy();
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
    await show(<TodayScreen />);
    expect(screen.getByText('Next: Push A, tomorrow')).toBeTruthy();
    await fireEvent.press(screen.getByText('Move next session'));
    expect(screen.queryByText(/Put back where planned/)).toBeNull();
    expect(screen.getByText('Thu, Dec 3')).toBeTruthy();
  });

  it('weekly: a session moved from a day still ahead goes back there', async () => {
    // Thursday's session moved to Saturday.
    await p.seed([weeklyOn(4), moveRow('2026-12-03', '2026-12-05')]);
    await p.live.load();
    await show(<TodayScreen />);
    await fireEvent.press(screen.getByText('Move next session'));
    // Its planned day is offered once, as putting it back.
    expect(screen.queryByText('Thu, Dec 3')).toBeNull();
    await fireEvent.press(screen.getByText('Put back where planned (Thu, Dec 3)'));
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
    await show(<TodayScreen />);
    expect(screen.getByText('REST DAY')).toBeTruthy();
    expect(screen.getByText('Next: Push A, Thu, Dec 3')).toBeTruthy();
  });
});

describe('Schedule editor', () => {
  it('plans Push A on Mondays and Thursdays and saves it', async () => {
    await show(<ScheduleScreen />);
    await fireEvent.press(screen.getByLabelText('Mon: Rest'));
    await fireEvent.press(screen.getByText('Push A'));
    expect(screen.getByLabelText('Mon: Push A')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Thu: Rest'));
    // The sheet's choice (Monday's row says Push A too).
    await fireEvent.press(screen.getAllByText('Push A').at(-1)!);
    await fireEvent.press(screen.getByLabelText('Week starts on: Sunday'));
    await fireEvent.press(screen.getByText('Save schedule'));
    await flush();
    expect(mockBack).toHaveBeenCalled();
    expect(snap().schedule).toMatchObject({
      mode: 'weekly',
      week_start: 'sun',
      active: true,
      slots: [
        { slot: 1, routine_id: IDS.routine },
        { slot: 4, routine_id: IDS.routine },
      ],
    });
  });

  it('builds a rotation, and refuses an empty one', async () => {
    await show(<ScheduleScreen />);
    await fireEvent.press(screen.getByLabelText('Schedule type: Rotation'));
    await fireEvent.press(screen.getByText('Save schedule'));
    expect(screen.getByText('Add a day with a routine.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Add day'));
    await fireEvent.press(screen.getByText('Push A'));
    await fireEvent.press(screen.getByText('Add day'));
    await fireEvent.press(screen.getByText('Rest day'));
    expect(screen.getByLabelText('Day 2: Rest')).toBeTruthy();
    await fireEvent.press(screen.getByText('Save schedule'));
    await flush();
    expect(snap().schedule).toMatchObject({
      mode: 'rotation',
      slots: [
        { slot: 0, routine_id: IDS.routine },
        { slot: 1, routine_id: null },
      ],
    });
  });
});

describe('Settings', () => {
  it('switches to lb (and a lb step), turns cardio off and sets a goal', async () => {
    await show(<SettingsScreen />);
    await fireEvent.press(screen.getByLabelText('Weight: lb'));
    await flush();
    expect(snap().prefs).toMatchObject({ unit: 'lb', step: { step: 5, stepUnit: 'lb' } });
    expect(await screen.findByLabelText('Rounding step: 5 lb')).toBeTruthy();
    await fireEvent(screen.getByLabelText('Cardio'), 'valueChange', false);
    await flush();
    expect(snap().prefs.modules).toMatchObject({ cardio: false });
    await fireEvent.changeText(screen.getByLabelText('From'), '170');
    await fireEvent.changeText(screen.getByLabelText('To'), '160');
    await fireEvent.press(screen.getByText('Save goal'));
    expect(screen.getByText('The goal’s low end is above its high end')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('To'), '180');
    await fireEvent.press(screen.getByText('Save goal'));
    await flush();
    expect(snap().prefs.goalWeightKg.min).toBeCloseTo(77.11, 2);
  });

  it('two quick changes both stick', async () => {
    // A slow disk: the second change comes before the first is written and read back.
    const save = p.live.save.bind(p.live);
    const slow = jest.spyOn(p.live, 'save').mockImplementation(async (w) => {
      await new Promise((r) => setTimeout(r, 30));
      return save(w);
    });
    await show(<SettingsScreen />);
    await fireEvent.press(screen.getByLabelText('Weight: lb'));
    await fireEvent(screen.getByLabelText('Cardio'), 'valueChange', false);
    expect(snap().settings?.unit_weight ?? 'kg').toBe('kg');
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(snap().settings).toMatchObject({ unit_weight: 'lb', modules: { cardio: false } });
    expect(snap().prefs).toMatchObject({ unit: 'lb', modules: { cardio: false } });
    slow.mockRestore();
  });

  it('adds a gym (active at once), picks the active gym, and deletes it', async () => {
    await show(<SettingsScreen />);
    await fireEvent.press(screen.getByLabelText('Active gym: None'));
    expect(mockPush).toHaveBeenCalledWith('/gyms');
    await screen.unmount();

    await show(<GymEditScreen id="new" />);
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Basement');
    await fireEvent.press(screen.getByLabelText('Remove plate 7'));
    await fireEvent.press(screen.getByText('Save'));
    await flush();
    expect(mockBack).toHaveBeenCalled();
    const [gym] = snap().gyms;
    expect(gym).toMatchObject({ name: 'Basement', unit: 'kg' });
    expect(gym!.plates.map((x) => x.weight)).toEqual([25, 20, 15, 10, 5, 2.5]);
    expect(snap().prefs.gymId).toBe(gym!.id);
    await screen.unmount();

    await show(<GymsScreen />);
    expect(screen.getByLabelText('Basement, active')).toBeTruthy();
    await fireEvent.press(screen.getByText('Add gym'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/gyms/[id]', params: { id: 'new' } });
    await screen.unmount();

    await show(<SettingsScreen />);
    await fireEvent.press(screen.getByLabelText('Active gym: Basement'));
    await fireEvent.press(screen.getByText('No gym (round to the step)'));
    await flush();
    expect(snap().prefs.gymId).toBeNull();
    await screen.unmount();

    await show(<GymEditScreen id={gym!.id} />);
    await fireEvent.press(screen.getByText('Delete gym'));
    await fireEvent.press(screen.getAllByText('Delete gym').at(-1)!);
    await flush();
    expect(snap().gyms).toEqual([]);
  });

  it('picks the default rest from a list', async () => {
    await show(<SettingsScreen />);
    await fireEvent.press(screen.getByLabelText('Rest: 1:30'));
    await fireEvent.press(screen.getByText('2:00'));
    await flush();
    expect(snap().prefs.defaultRestSeconds).toBe(120);
  });

  it('shows the account, opens import and export on the web, licenses, and signs out', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show(<SettingsScreen />);
    expect(screen.getByText('me@example.com')).toBeTruthy();
    expect(screen.getByText('http://100.64.0.7:8080')).toBeTruthy();
    expect(screen.getByTestId('settings-version')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-import'));
    expect(openURL).toHaveBeenLastCalledWith('http://100.64.0.7:8080/fitness/import');
    await fireEvent.press(screen.getByTestId('settings-export'));
    expect(openURL).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByTestId('settings-licenses'));
    expect(mockPush).toHaveBeenCalledWith('/licenses');
    await fireEvent.press(screen.getByTestId('settings-sync'));
    expect(mockNavigate).toHaveBeenCalledWith('/profile');
    await fireEvent.press(screen.getByTestId('settings-sign-out'));
    await flush();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    openURL.mockRestore();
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
