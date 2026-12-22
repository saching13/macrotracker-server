import { statsContext } from '@macrotracker/shared';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { calendarMonth } from '../../src/history/calendar';
import type { FeedCard } from '../../src/history/feed';
import { MonthGrid } from '../../src/history/ui/month-grid';
import { PastExercise } from '../../src/history/ui/past-exercise';
import { WorkoutCard } from '../../src/history/ui/workout-card';
import { defaultProgression } from '../../src/routines/editor';
import {
  RoutineExerciseCard,
  type RoutineExerciseCardProps,
  RoutineSetRow,
} from '../../src/routines/ui/routine-exercise';
import { groupWorkouts } from '../../src/workout/derive';
import { emptySet } from '../../src/workout/session';
import type {
  RoutineExerciseRow,
  RoutineSetRow as RoutineSet,
  WorkoutExerciseRow,
} from '../../src/workout/types';
import { ExerciseCard } from '../../src/workout/ui/exercise-card';

const card: FeedCard = {
  id: 'w1',
  title: 'Push A',
  local_date: '2026-12-01',
  started_at: '2026-12-01T08:00:00.000Z',
  duration_s: 3900,
  volume_kg: 4520,
  sets: 12,
  prs: 2,
  exercises: [
    { title: 'Bench Press', sets: 4 },
    { title: 'Incline Press', sets: 3 },
    { title: 'Fly', sets: 3 },
    { title: 'Dip', sets: 2 },
    { title: 'Pushdown', sets: 3 },
    { title: 'Raise', sets: 3 },
  ],
};

describe('WorkoutCard', () => {
  it('shows the day, duration, volume in the user’s unit, sets, records and exercises', async () => {
    const onPress = jest.fn();
    await render(<WorkoutCard card={card} unit="lb" today="2026-12-03" onPress={onPress} />);
    expect(screen.getByText('Tue, Dec 1')).toBeTruthy();
    expect(screen.getByText('1:05:00')).toBeTruthy();
    expect(screen.getByText('9,965 lb')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByLabelText('2 personal records')).toBeTruthy();
    expect(screen.getByText('4 × Bench Press')).toBeTruthy();
    expect(screen.queryByText('3 × Pushdown')).toBeNull();
    expect(screen.getByText('and 2 more exercises')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Push A, Tue, Dec 1'));
    expect(onPress).toHaveBeenCalled();
  });
});

describe('MonthGrid', () => {
  it('marks trained days and opens a day; days outside the month are inert', async () => {
    const w = (id: string, date: string) => ({
      id,
      routine_id: null,
      schedule_slot: null,
      title: id,
      notes: null,
      started_at: `${date}T08:00:00.000Z`,
      ended_at: `${date}T09:00:00.000Z`,
      local_date: date,
    });
    const history = groupWorkouts([w('a', '2026-12-01'), w('b', '2026-12-01'), w('c', '2026-12-09')], [], []);
    const cal = calendarMonth(
      history,
      statsContext({ exercises: new Map() }),
      '2026-12',
      'mon',
      '2026-12-10',
    );
    const onSelect = jest.fn();
    await render(<MonthGrid cal={cal} weekStart="mon" selected="2026-12-09" onSelect={onSelect} />);
    expect(screen.getByLabelText('2026-12-01: 2 workouts')).toBeTruthy();
    expect(screen.getByLabelText('2026-12-02: no workout')).toBeTruthy();
    expect(screen.getByLabelText('2026-12-09: 1 workout').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByLabelText('2026-12-01: 2 workouts'));
    expect(onSelect).toHaveBeenCalledWith('2026-12-01');
    expect(screen.getByLabelText('2026-11-30: no workout').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });
});

describe('PastExercise', () => {
  it('lists sets with their numbers, effort and PR badges', async () => {
    const e: WorkoutExerciseRow = {
      id: 'e1',
      workout_id: 'w1',
      exercise_id: 'bench',
      exercise_title: 'Bench Press',
      substituted_for: null,
      position: 0,
      superset_group: null,
      notes: null,
    };
    const sets = [
      { ...emptySet('s0', 'e1', 0, 'warmup'), weight_kg: 20, reps: 10 },
      { ...emptySet('s1', 'e1', 1), weight_kg: 100, reps: 5, rpe: 8.5 },
    ];
    await render(
      <PastExercise
        exercise={e}
        sets={sets}
        type="weight_reps"
        unit="kg"
        distanceUnit="km"
        superset="Superset A"
        substitutedFor="Incline Press"
        prsBySet={new Map([['s1', ['heaviest', 'e1rm']]])}
        sessionPrs={['session_volume']}
      />,
    );
    expect(screen.getByText('W')).toBeTruthy();
    expect(screen.getByText('100 kg × 5 · RPE 8.5')).toBeTruthy();
    expect(screen.getByLabelText('Personal record: Heaviest weight, Best 1RM')).toBeTruthy();
    expect(screen.getByText('Session volume')).toBeTruthy();
    expect(screen.getByText('Instead of Incline Press')).toBeTruthy();
    expect(screen.getByText('Superset A')).toBeTruthy();
  });
});

describe('ExerciseCard when editing a past workout', () => {
  it('has no ✓, stopwatch, warm-up button or pinned note; add set is off at the limit', async () => {
    const e: WorkoutExerciseRow = {
      id: 'e1',
      workout_id: 'w1',
      exercise_id: 'plank',
      exercise_title: 'Plank',
      substituted_for: null,
      position: 0,
      superset_group: null,
      notes: null,
    };
    const onSetChange = jest.fn();
    await render(
      <ExerciseCard
        exercise={e}
        title="Plank"
        type="weight_duration"
        sets={[{ ...emptySet('s1', 'e1', 0), duration_s: 60, completed_at: '2026-12-01T08:10:00.000Z' }]}
        unit="kg"
        distanceUnit="km"
        previous={new Map()}
        prsBySet={new Map()}
        sessionPrs={[]}
        pinnedNote="seat 4"
        superset={null}
        substitutedFor={null}
        stopwatch={null}
        onSetChange={onSetChange}
        setMenu={() => []}
        onDeleteSet={() => undefined}
        onAddSet={null}
        menu={[]}
      />,
    );
    expect(screen.queryByLabelText('Complete set 1')).toBeNull();
    expect(screen.queryByLabelText('Set 1 start stopwatch')).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Note/ })).toBeNull();
    expect(screen.queryByLabelText('Plank pinned note')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Set' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    const time = screen.getByLabelText('Set 1 time');
    expect(time.props.value).toBe('1:00');
    await fireEvent(time, 'focus');
    await fireEvent.changeText(time, '1:15');
    await fireEvent(time, 'blur');
    expect(onSetChange).toHaveBeenCalledWith('s1', { duration_s: 75 });
  });
});

const rset = (over: Partial<RoutineSet> = {}): RoutineSet => ({
  id: 'rs1',
  routine_exercise_id: 're1',
  position: 0,
  type: 'normal',
  reps_min: 8,
  reps_max: 12,
  weight_kg: 60,
  duration_s: null,
  distance_m: null,
  rpe_target: null,
  rir_target: null,
  ...over,
});

describe('RoutineSetRow', () => {
  it('edits the weight in the user’s unit and the rep range; flags min above max', async () => {
    const onChange = jest.fn();
    await render(
      <RoutineSetRow
        set={rset()}
        number={1}
        exerciseType="weight_reps"
        unit="lb"
        distanceUnit="km"
        onChange={onChange}
        onActions={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Set 1 weight (lb)').props.value).toBe('132.28');
    const min = screen.getByLabelText('Set 1 reps from');
    await fireEvent(min, 'focus');
    await fireEvent.changeText(min, '6');
    await fireEvent(min, 'blur');
    expect(onChange).toHaveBeenCalledWith({ reps_min: 6 });
    const max = screen.getByLabelText('Set 1 reps to');
    await fireEvent(max, 'focus');
    await fireEvent.changeText(max, '');
    await fireEvent(max, 'blur');
    expect(onChange).toHaveBeenCalledWith({ reps_max: null });
    await screen.unmount();

    await render(
      <RoutineSetRow
        set={rset({ reps_min: 12, reps_max: 8, type: 'warmup' })}
        number={0}
        exerciseType="weight_reps"
        unit="kg"
        distanceUnit="km"
        onChange={onChange}
        onActions={() => undefined}
      />,
    );
    expect(screen.getByText('W')).toBeTruthy();
    expect(screen.getByText('min > max')).toBeTruthy();
  });
});

describe('RoutineExerciseCard', () => {
  const re: RoutineExerciseRow = {
    id: 're1',
    routine_id: 'r1',
    exercise_id: 'bench',
    alternates: ['incline'],
    position: 0,
    superset_group: 0,
    rest_seconds: null,
    notes: null,
    progression: null,
  };
  const props = (over: Partial<RoutineExerciseCardProps> = {}): RoutineExerciseCardProps => ({
    exercise: re,
    title: 'Bench Press',
    type: 'weight_reps',
    sets: [rset()],
    unit: 'kg',
    distanceUnit: 'km',
    superset: 'Superset A',
    backups: [{ id: 'incline', title: 'Incline Press' }],
    defaultRestSeconds: 90,
    onMenu: jest.fn(),
    onSetChange: jest.fn(),
    onSetActions: jest.fn(),
    onAddSet: jest.fn(),
    onChange: jest.fn(),
    onRemoveBackup: jest.fn(),
    ...over,
  });

  it('sets rest, removes a backup, picks a progression rule', async () => {
    const p = props();
    await render(<RoutineExerciseCard {...p} />);
    expect(screen.getByText('Superset A')).toBeTruthy();
    const rest = screen.getByLabelText('Bench Press rest');
    expect(rest.props.placeholder).toBe('1:30');
    await fireEvent(rest, 'focus');
    await fireEvent.changeText(rest, '2:30');
    await fireEvent(rest, 'blur');
    expect(p.onChange).toHaveBeenCalledWith({ rest_seconds: 150 });
    await fireEvent.press(screen.getByLabelText('Remove backup Incline Press'));
    expect(p.onRemoveBackup).toHaveBeenCalledWith('incline');
    await fireEvent.press(screen.getByLabelText('Bench Press progression: Double'));
    expect(p.onChange).toHaveBeenCalledWith({ progression: defaultProgression('double', 'kg') });
    await fireEvent.press(screen.getByRole('button', { name: '+ Add set' }));
    expect(p.onAddSet).toHaveBeenCalled();
  });

  it('edits a rule’s numbers, or turns it off', async () => {
    const prog = defaultProgression('linear', 'kg');
    const p = props({ exercise: { ...re, progression: prog } });
    await render(<RoutineExerciseCard {...p} />);
    const inc = screen.getByLabelText('Bench Press increment (kg)');
    await fireEvent(inc, 'focus');
    await fireEvent.changeText(inc, '5');
    await fireEvent(inc, 'blur');
    expect(p.onChange).toHaveBeenCalledWith({ progression: { ...prog, increment: 5 } });
    await fireEvent.press(screen.getByLabelText('Bench Press progression: Off'));
    expect(p.onChange).toHaveBeenCalledWith({ progression: null });
  });
});
