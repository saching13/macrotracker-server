import { statsContext } from '@macrotracker/shared';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { calendarMonth } from '../../src/history/calendar';
import type { FeedCard } from '../../src/history/feed';
import { MonthGrid } from '../../src/history/ui/month-grid';
import { PastExercise } from '../../src/history/ui/past-exercise';
import { WorkoutRow } from '../../src/history/ui/workout-row';
import { groupWorkouts } from '../../src/workout/derive';
import { emptySet } from '../../src/workout/session';
import type { WorkoutExerciseRow } from '../../src/workout/types';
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

describe('WorkoutRow', () => {
  const props = { card, unit: 'lb' as const, today: '2026-12-03', onPress: jest.fn(), onDelete: jest.fn() };
  const label =
    'Push A, Tue, Dec 1, 1:05:00, 9,965 lb, 2 personal records, ' +
    'Bench Press, Incline Press, Fly, Dip, Pushdown, Raise';
  beforeEach(() => jest.clearAllMocks());

  it('shows the day, duration, volume in the user’s unit, records and exercises', async () => {
    await render(<WorkoutRow {...props} />);
    expect(screen.getByText('Tue, Dec 1 · 1:05:00 · 9,965 lb')).toBeTruthy();
    expect(screen.getByTestId('icon-trophy', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    const exercises = screen.getByText('Bench Press, Incline Press, Fly, Dip, Pushdown, Raise');
    expect(exercises.props.numberOfLines).toBe(2);
    await fireEvent.press(screen.getByText('Push A'));
    expect(props.onPress).toHaveBeenCalledTimes(1);
  });

  it('has no trophy without records', async () => {
    await render(<WorkoutRow {...props} card={{ ...card, prs: 0 }} />);
    expect(screen.queryByTestId('icon-trophy', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByLabelText(/record/)).toBeNull();
  });

  it('is one element to a screen reader, which opens it and has a Delete action', async () => {
    await render(<WorkoutRow {...props} />);
    const row = screen.getAllByRole('button', { name: label })[0]!;
    expect(row.props.accessible).toBe(true);
    expect(row.props.accessibilityActions).toEqual([{ name: 'delete', label: 'Delete' }]);
    await fireEvent(row, 'accessibilityTap');
    expect(props.onPress).toHaveBeenCalledTimes(1);
    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
    expect(props.onDelete).toHaveBeenCalledTimes(1);
  });

  it('deletes from the button a swipe uncovers', async () => {
    await render(<WorkoutRow {...props} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete Push A' }));
    expect(props.onDelete).toHaveBeenCalledTimes(1);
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
    expect(screen.getByLabelText('Warm-up set, 20 kg × 10')).toBeTruthy();
    expect(screen.getByText('100 kg × 5 · RPE 8.5')).toBeTruthy();
    expect(
      screen.getByLabelText('Set 1, 100 kg × 5, RPE 8.5, Personal record: Heaviest weight, Best 1RM'),
    ).toBeTruthy();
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
