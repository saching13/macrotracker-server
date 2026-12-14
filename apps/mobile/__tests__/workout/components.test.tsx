import { fireEvent, render, screen } from '@testing-library/react-native';
import { emptySet } from '../../src/workout/session';
import type { WorkoutExerciseRow, WorkoutSetRow } from '../../src/workout/types';
import { ExerciseCard, type ExerciseCardProps } from '../../src/workout/ui/exercise-card';
import { SetRow, type SetRowProps } from '../../src/workout/ui/set-row';

const set = (over: Partial<WorkoutSetRow> = {}): WorkoutSetRow => ({ ...emptySet('s1', 'we1', 0), ...over });

async function row(over: Partial<SetRowProps> = {}) {
  const props: SetRowProps = {
    set: set({ target_weight_kg: 100, target_reps: 5, target_reason: 'Routine target' }),
    number: 1,
    exerciseType: 'weight_reps',
    unit: 'kg',
    previous: { weight_kg: 97.5, reps: 5, duration_s: null, distance_m: null },
    pr: false,
    effort: 'rpe',
    onChange: jest.fn(),
    onToggle: jest.fn(),
    onActions: jest.fn(),
    onStopwatch: jest.fn(),
    ...over,
  };
  await render(<SetRow {...props} />);
  return props;
}

describe('SetRow', () => {
  it('shows Previous, the target as placeholder and its reason', async () => {
    await row();
    expect(screen.getByText('97.5 kg × 5')).toBeTruthy();
    expect(screen.getByText('Target 100 kg × 5 · Routine target')).toBeTruthy();
    expect(screen.getByLabelText('Set 1 weight (kg)').props.placeholder).toBe('100');
    expect(screen.getByLabelText('Set 1 reps').props.placeholder).toBe('5');
  });

  it('commits typed values on blur, in kg, and RPE snapped to half steps', async () => {
    const p = await row({ unit: 'lb' });
    const weight = screen.getByLabelText('Set 1 weight (lb)');
    await fireEvent(weight, 'focus');
    await fireEvent.changeText(weight, '225');
    expect(p.onChange).not.toHaveBeenCalled(); // nothing half-typed reaches the database
    await fireEvent(weight, 'blur');
    const kg = (p.onChange as jest.Mock).mock.calls[0][0].weight_kg;
    expect(kg).toBeCloseTo(102.058, 3);
    const rpe = screen.getByLabelText('Set 1 RPE');
    await fireEvent(rpe, 'focus');
    await fireEvent.changeText(rpe, '8.3');
    await fireEvent(rpe, 'submitEditing');
    expect(p.onChange).toHaveBeenLastCalledWith({ rpe: 8.5 });
  });

  it('✓ completes, the badge opens set options, a PR shows its badge', async () => {
    const p = await row({
      pr: true,
      set: set({ completed_at: '2026-12-01T08:00:00.000Z', weight_kg: 100, reps: 5 }),
    });
    const check = screen.getByLabelText('Complete set 1');
    expect(check.props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(check);
    expect(p.onToggle).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Set 1 options'));
    expect(p.onActions).toHaveBeenCalled();
    expect(screen.getByLabelText('Personal record')).toBeTruthy();
  });

  it('a warm-up is labeled W; timed exercises get a stopwatch, cardio distance and time', async () => {
    const p = await row({ set: set({ type: 'warmup' }), exerciseType: 'duration', previous: null });
    expect(screen.getByText('W')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Warm-up set start stopwatch'));
    expect(p.onStopwatch).toHaveBeenCalled();
    await screen.unmount();

    await row({ exerciseType: 'duration', stopwatch: { running: true, elapsedS: 65 }, previous: null });
    expect(screen.getByText('1:05')).toBeTruthy();
    await screen.unmount();

    const c = await row({
      exerciseType: 'distance_duration',
      previous: { weight_kg: null, reps: null, duration_s: 1500, distance_m: 5000 },
    });
    expect(screen.getByText('5 km · 25:00')).toBeTruthy();
    const time = screen.getByLabelText('Set 1 time');
    await fireEvent(time, 'focus');
    await fireEvent.changeText(time, '24:30');
    await fireEvent(time, 'blur');
    expect(c.onChange).toHaveBeenCalledWith({ duration_s: 1470 });
  });
});

describe('ExerciseCard', () => {
  const exercise: WorkoutExerciseRow = {
    id: 'we1',
    workout_id: 'w1',
    exercise_id: 'bench',
    exercise_title: 'Bench Press (Barbell)',
    substituted_for: 'dips',
    position: 0,
    superset_group: 0,
    notes: null,
  };

  async function card(over: Partial<ExerciseCardProps> = {}) {
    const props: ExerciseCardProps = {
      exercise,
      title: exercise.exercise_title,
      type: 'weight_reps',
      sets: [
        set({ id: 'w', type: 'warmup', position: 0 }),
        set({ id: 'a', position: 1 }),
        set({ id: 'b', position: 2, completed_at: '2026-12-01T08:00:00.000Z', weight_kg: 100, reps: 5 }),
      ],
      unit: 'kg',
      previous: new Map(),
      prsBySet: new Map([['b', ['heaviest']]]),
      sessionPrs: ['session_volume'],
      pinnedNote: 'Seat at 4',
      superset: 'Superset A',
      substitutedFor: 'Dips',
      stopwatch: null,
      onSetChange: jest.fn(),
      onToggleSet: jest.fn(),
      onSetActions: jest.fn(),
      onStopwatch: jest.fn(),
      onAddSet: jest.fn(),
      onWarmups: jest.fn(),
      onMenu: jest.fn(),
      onPinnedNote: jest.fn(),
      ...over,
    };
    await render(<ExerciseCard {...props} />);
    return props;
  }

  it('numbers working sets, shows its superset, backup and records', async () => {
    await card();
    expect(screen.getByText('Superset A')).toBeTruthy();
    expect(screen.getByText('Instead of Dips')).toBeTruthy();
    expect(screen.getByText('W')).toBeTruthy();
    expect(screen.getByLabelText('Complete set 1')).toBeTruthy();
    expect(screen.getByLabelText('Complete set 2')).toBeTruthy();
    expect(screen.getByText('Session volume')).toBeTruthy();
    expect(screen.getAllByLabelText('Personal record')).toHaveLength(1);
  });

  it('edits the pinned note in place and routes set actions', async () => {
    const p = await card();
    const note = screen.getByLabelText('Bench Press (Barbell) pinned note');
    expect(note.props.value).toBe('Seat at 4');
    await fireEvent(note, 'focus');
    await fireEvent.changeText(note, 'Seat at 5 ');
    await fireEvent(note, 'blur');
    expect(p.onPinnedNote).toHaveBeenCalledWith('Seat at 5');

    await fireEvent.press(screen.getByLabelText('Complete set 1'));
    expect(p.onToggleSet).toHaveBeenCalledWith('a');
    await fireEvent.press(screen.getByText('+ Add set'));
    expect(p.onAddSet).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Warm-up sets'));
    expect(p.onWarmups).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Bench Press (Barbell) options'));
    expect(p.onMenu).toHaveBeenCalled();
  });

  it('switches the effort column between RPE and RIR', async () => {
    const p = await card();
    await fireEvent.press(screen.getByLabelText('Log RIR instead'));
    const rir = screen.getByLabelText('Set 1 RIR');
    await fireEvent(rir, 'focus');
    await fireEvent.changeText(rir, '2');
    await fireEvent(rir, 'blur');
    expect(p.onSetChange).toHaveBeenCalledWith('a', { rir: 2 });
  });

  it('no warm-up button for exercises without weight', async () => {
    await card({ type: 'duration' });
    expect(screen.queryByText('Warm-up sets')).toBeNull();
  });
});
