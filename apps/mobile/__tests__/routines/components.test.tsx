import { fireEvent, render, screen } from '@testing-library/react-native';
import { defaultProgression } from '../../src/routines/editor';
import {
  RoutineExerciseCard,
  type RoutineExerciseCardProps,
  RoutineSetRow,
} from '../../src/routines/ui/routine-exercise';
import type { RoutineExerciseRow, RoutineSetRow as RoutineSet } from '../../src/workout/types';

const item = (name: string) => screen.getByRole('menuitem', { name });
async function commit(label: string, text: string) {
  const field = screen.getByLabelText(label);
  await fireEvent(field, 'focus');
  await fireEvent.changeText(field, text);
  await fireEvent(field, 'blur');
}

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
        menu={[]}
        onDelete={() => undefined}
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
        menu={[]}
        onDelete={() => undefined}
      />,
    );
    expect(screen.getByText('W')).toBeTruthy();
    expect(screen.getByText('The lowest reps are above the highest.')).toBeTruthy();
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
    menu: [],
    onSetChange: jest.fn(),
    setMenu: () => [],
    onDeleteSet: jest.fn(),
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
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Double' }));
    expect(p.onChange).toHaveBeenCalledWith({ progression: defaultProgression('double', 'kg') });
    await fireEvent.press(screen.getByRole('button', { name: 'Add Set' }));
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
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Off' }));
    expect(p.onChange).toHaveBeenCalledWith({ progression: null });
  });

  it('bounds a rule’s three numbers', async () => {
    const prog = defaultProgression('double', 'kg');
    const p = props({ exercise: { ...re, progression: prog } });
    await render(<RoutineExerciseCard {...p} />);
    for (const [label, bad] of [
      ['Bench Press increment (kg)', ['0', '1001', 'x']],
      ['Bench Press misses before a deload', ['0', '21']],
      ['Bench Press deload percent', ['51']],
    ] as const) {
      for (const text of bad) await commit(label, text);
    }
    expect(p.onChange).not.toHaveBeenCalled();
    await commit('Bench Press misses before a deload', '4');
    expect(p.onChange).toHaveBeenLastCalledWith({ progression: { ...prog, stall_limit: 4 } });
    await commit('Bench Press deload percent', '12.5');
    expect(p.onChange).toHaveBeenLastCalledWith({ progression: { ...prog, deload_percent: 12.5 } });
  });

  it('a set is deleted by a swipe or from its number’s menu; Add Set is off at the limit', async () => {
    const remove = jest.fn();
    const p = props({
      setMenu: () => [{ key: 'delete', title: 'Delete Set', onPress: remove }],
      onAddSet: null,
    });
    await render(<RoutineExerciseCard {...p} />);
    await fireEvent.press(screen.getByLabelText('Delete set 1'));
    expect(p.onDeleteSet).toHaveBeenCalledWith('rs1');
    await fireEvent.press(item('Delete Set'));
    expect(remove).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add Set' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('no longer says the targets are still to come', async () => {
    const p = props({ exercise: { ...re, progression: defaultProgression('double', 'kg') } });
    await render(<RoutineExerciseCard {...p} />);
    expect(screen.queryByText(/progression engine/)).toBeNull();
  });
});
