import { Dimensions } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone } from '../../test/workout';
import type { LiveWorkout } from '../../src/workout/live';
import { emptySet, exercisesOf, setsOf } from '../../src/workout/session';
import type { WorkoutExerciseRow, WorkoutSetRow } from '../../src/workout/types';
import { ExerciseCard, type ExerciseCardProps } from '../../src/workout/ui/exercise-card';
import { SetRow, type SetRowProps } from '../../src/workout/ui/set-row';
import { ActionSheet } from '../../src/workout/ui/sheet';

const set = (over: Partial<WorkoutSetRow> = {}): WorkoutSetRow => ({ ...emptySet('s1', 'we1', 0), ...over });

const copySet = jest.fn();

async function row(over: Partial<SetRowProps> = {}) {
  const props: SetRowProps = {
    set: set({ target_weight_kg: 100, target_reps: 5, target_reason: 'Routine target' }),
    number: 1,
    exerciseType: 'weight_reps',
    unit: 'kg',
    distanceUnit: 'km',
    previous: { weight_kg: 97.5, reps: 5, duration_s: null, distance_m: null },
    pr: false,
    effort: 'rpe',
    onChange: jest.fn(),
    onToggle: jest.fn(),
    menu: [{ key: 'copy', title: 'Copy Set', onPress: copySet }],
    onDelete: jest.fn(),
    showTarget: true,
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

  it('puts Previous under the values when the text is large', async () => {
    Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 2 } });
    await row();
    expect(screen.queryByText('97.5 kg × 5')).toBeNull();
    expect(screen.getByText('Previous 97.5 kg × 5')).toBeTruthy();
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

  it('shows how to load the bar at the active gym', async () => {
    await row({ plates: '20 + 2×(20, 20) kg' });
    expect(screen.getByTestId('set-plates')).toBeTruthy();
    expect(screen.getByLabelText('Load 20 + 2×(20, 20) kg')).toBeTruthy();
    await screen.unmount();
    await row();
    expect(screen.queryByTestId('set-plates')).toBeNull();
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
    expect(screen.getByLabelText('Set 1 options')).toBeTruthy();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Copy Set' }));
    expect(copySet).toHaveBeenCalled();
    expect(screen.getByLabelText('Personal record')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete set 1' }));
    expect(p.onDelete).toHaveBeenCalled();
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
    expect(screen.getByText('Previous 5 km · 25:00')).toBeTruthy();
    const time = screen.getByLabelText('Set 1 time');
    await fireEvent(time, 'focus');
    await fireEvent.changeText(time, '24:30');
    await fireEvent(time, 'blur');
    expect(c.onChange).toHaveBeenCalledWith({ duration_s: 1470 });
  });

  it('cardio distance is in the user’s distance unit', async () => {
    const p = await row({
      exerciseType: 'distance_duration',
      distanceUnit: 'mi',
      previous: { weight_kg: null, reps: null, duration_s: 1500, distance_m: 5000 },
    });
    expect(screen.getByText('Previous 3.107 mi · 25:00')).toBeTruthy();
    const distance = screen.getByLabelText('Set 1 distance (mi)');
    expect(distance.props.placeholder).toBe('3.107');
    await fireEvent(distance, 'focus');
    await fireEvent.changeText(distance, '2');
    await fireEvent(distance, 'blur');
    expect(p.onChange).toHaveBeenCalledWith({ distance_m: 3218.688 });
  });

  it('✓ with the keyboard still open commits what was typed first', async () => {
    const order: string[] = [];
    const p = await row({
      onChange: jest.fn(() => order.push('change')),
      onToggle: jest.fn(() => order.push('toggle')),
    });
    const weight = screen.getByLabelText('Set 1 weight (kg)');
    await fireEvent(weight, 'focus');
    await fireEvent.changeText(weight, '105');
    await fireEvent.press(screen.getByLabelText('Complete set 1')); // no blur first
    expect(p.onChange).toHaveBeenCalledWith({ weight_kg: 105 });
    expect(order).toEqual(['change', 'toggle']);
    // The blur that follows commits nothing twice.
    await fireEvent(weight, 'blur');
    expect(p.onChange).toHaveBeenCalledTimes(1);
  });

  it('a typo keeps the old value; clearing a cell clears it', async () => {
    const p = await row({ set: set({ weight_kg: 100, reps: 5, rpe: 8 }) });
    const weight = screen.getByLabelText('Set 1 weight (kg)');
    await fireEvent(weight, 'focus');
    await fireEvent.changeText(weight, '10o');
    await fireEvent(weight, 'blur');
    expect(p.onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Set 1 weight (kg)').props.value).toBe('100');

    const rpe = screen.getByLabelText('Set 1 RPE');
    await fireEvent(rpe, 'focus');
    await fireEvent.changeText(rpe, '12'); // out of range
    await fireEvent(rpe, 'submitEditing');
    expect(p.onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Set 1 RPE').props.value).toBe('8');

    const reps = screen.getByLabelText('Set 1 reps');
    await fireEvent(reps, 'focus');
    await fireEvent.changeText(reps, '');
    await fireEvent(reps, 'blur');
    expect(p.onChange).toHaveBeenCalledWith({ reps: null });
  });
});

describe('a set row on the live workout', () => {
  /** The first exercise's card, following the live session as the screen does. */
  function FirstCard({ live }: { live: LiveWorkout }) {
    const snap = useSyncExternalStore(live.subscribe, live.getSnapshot);
    const s = snap.session!;
    const e = exercisesOf(s)[0]!;
    return (
      <ExerciseCard
        exercise={e}
        title={e.exercise_title}
        type={live.infoFor(e.id).type}
        sets={setsOf(s, e.id)}
        unit={snap.prefs.unit}
        distanceUnit={snap.prefs.distance}
        previous={snap.previous}
        prsBySet={snap.prs.bySet}
        sessionPrs={[]}
        pinnedNote={null}
        superset={null}
        substitutedFor={null}
        stopwatch={null}
        onSetChange={(id, patch) => void live.updateSet(id, patch)}
        onToggleSet={(id) => void live.toggleSet(id)}
        setMenu={() => []}
        onDeleteSet={() => undefined}
        onStopwatch={() => undefined}
        onAddSet={() => undefined}
        menu={[]}
        onPinnedNote={() => undefined}
      />
    );
  }

  it('typing 105 and tapping ✓ stores 105, not the target', async () => {
    const p = await workoutPhone(new ManualClock());
    await p.seed(libraryAndRoutine());
    await p.live.load();
    await p.live.startRoutine(IDS.routine);
    await render(<FirstCard live={p.live} />);
    const weight = screen.getByLabelText('Set 1 weight (kg)');
    expect(weight.props.placeholder).toBe('100'); // the target
    await fireEvent(weight, 'focus');
    await fireEvent.changeText(weight, '105');
    await fireEvent.press(screen.getByLabelText('Complete set 1'));
    await act(async () => {
      await new Promise((r) => setImmediate(r));
    });
    const first = setsOf(
      p.live.getSnapshot().session!,
      exercisesOf(p.live.getSnapshot().session!)[0]!.id,
    )[0]!;
    expect(first).toMatchObject({ weight_kg: 105, reps: 5, completed_at: expect.any(String) });
    const stored = (await p.rows('fit_workout_sets')).find((r) => r.id === first.id);
    expect(stored).toMatchObject({ weight_kg: 105, reps: 5, completed_at: expect.any(String) });
  });
});

describe('ActionSheet', () => {
  it('an afterClose action waits for the sheet to finish closing (iOS); others run at once', async () => {
    const swap = jest.fn();
    const move = jest.fn();
    const onClose = jest.fn();
    const metrics = {
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    };
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <ActionSheet
          visible
          onClose={onClose}
          title="Bench"
          actions={[
            { label: 'Move up', onPress: move },
            { label: 'Swap exercise', onPress: swap, afterClose: true },
          ]}
        />
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByText('Move up'));
    expect(move).toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Swap exercise'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(swap).not.toHaveBeenCalled(); // the picker would open over a dismissing modal
    // The modal finishes closing.
    let modal = screen.getByText('Bench').parent;
    while (modal && !modal.props.onDismiss) modal = modal.parent;
    await fireEvent(modal!, 'dismiss');
    expect(swap).toHaveBeenCalledTimes(1);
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

  const swap = jest.fn();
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
      distanceUnit: 'km',
      previous: new Map(),
      prsBySet: new Map([['b', ['heaviest']]]),
      sessionPrs: ['session_volume'],
      pinnedNote: 'Seat at 4',
      superset: 'Superset A',
      substitutedFor: 'Dips',
      stopwatch: null,
      onSetChange: jest.fn(),
      onToggleSet: jest.fn(),
      setMenu: () => [],
      onDeleteSet: jest.fn(),
      onStopwatch: jest.fn(),
      onAddSet: jest.fn(),
      menu: [{ key: 'swap', title: 'Swap', onPress: swap }],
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
    await fireEvent.press(screen.getByText('Add Set'));
    expect(p.onAddSet).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Swap' }));
    expect(swap).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete set 2' }));
    expect(p.onDeleteSet).toHaveBeenCalledWith('b');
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

  it('shows a note only when there is one, and Add Note opens it', async () => {
    const p = await card({ pinnedNote: null });
    const label = 'Bench Press (Barbell) pinned note';
    expect(screen.queryByLabelText(label)).toBeNull();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Add Note' }));
    await fireEvent(screen.getByLabelText(label), 'focus');
    await fireEvent.changeText(screen.getByLabelText(label), 'Seat at 4');
    await fireEvent(screen.getByLabelText(label), 'blur');
    expect(p.onPinnedNote).toHaveBeenCalledWith('Seat at 4');
  });

  const target = (id: string, position: number, kg: number, over: Partial<WorkoutSetRow> = {}) =>
    set({ id, position, target_weight_kg: kg, target_reps: 5, target_reason: 'All reps last time', ...over });

  it('shows a target the working sets share once, with the rest time', async () => {
    await card({
      restS: 150,
      sets: [
        target('w', 0, 40, { type: 'warmup', target_reason: null }),
        target('a', 1, 100),
        target('b', 2, 100),
      ],
    });
    expect(screen.getByText('Target 100 kg × 5 · Rest 2:30')).toBeTruthy();
    expect(screen.getByText('All reps last time')).toBeTruthy();
    // The warm-up's own target isn't the shared one.
    expect(screen.getAllByText(/^Target /)).toHaveLength(2);
    expect(screen.getByText('Target 40 kg × 5')).toBeTruthy();
  });

  it('shows targets that differ under each set', async () => {
    await card({ restS: 90, sets: [target('a', 0, 100), target('b', 1, 90)] });
    expect(screen.getByText('Rest 1:30')).toBeTruthy();
    expect(screen.getByText('Target 100 kg × 5 · All reps last time')).toBeTruthy();
    expect(screen.getByText('Target 90 kg × 5 · All reps last time')).toBeTruthy();
  });

  it('takes the effort column from outside, so the choice outlives the screen', async () => {
    const onEffort = jest.fn();
    await card({ effort: 'rir', onEffort });
    expect(screen.getByLabelText('Set 1 RIR')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Log RPE instead'));
    expect(onEffort).toHaveBeenCalledWith('rpe');
  });
});
