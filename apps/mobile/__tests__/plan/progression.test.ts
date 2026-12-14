import { LAST_TIME_REASON, units } from '@macrotracker/shared';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';
import { ROUTINE_TARGET_REASON, progressionTargetFn, routinePlan } from '../../src/workout/plan';
import { exercisesOf, setsOf } from '../../src/workout/session';
import type { LocalWrite } from '../../src/sync/types';
import { DEFAULT_PREFS } from '../../src/workout/types';

/*
 * The progression engine on the phone: Start plans each set from the local
 * history (with the targets those sessions were planned with), in the user's
 * unit and rounding step, and stores the target and its reason on the set.
 */

const lb = (kg: number | null) => (kg === null ? null : Number(units.kgToDisplay(kg, 'lb').toFixed(3)));

/** Bench progresses linearly by 5 lb; the account is in lb with a 5 lb step. */
function lbLinear(): LocalWrite[] {
  return libraryAndRoutine().map((w) => {
    if (w.op !== 'upsert') return w;
    if (w.table === 'fit_settings') {
      return { ...w, row: { ...w.row, unit_weight: 'lb', weight_step: 5, weight_step_unit: 'lb' } };
    }
    if (w.table === 'fit_routine_exercises' && w.row.id === IDS.reBench) {
      return {
        ...w,
        row: {
          ...w.row,
          progression: {
            rule: 'linear',
            increment: 5,
            increment_unit: 'lb',
            stall_limit: 3,
            deload_percent: 10,
          },
        },
      };
    }
    return w;
  });
}

/** Last week's bench, planned at `targetKg` (the stored targets the engine judges it by). */
function benchPlannedAt(targetKg: number | null): LocalWrite[] {
  return lastWeeksBench().map((w) =>
    w.op === 'upsert' && w.table === 'fit_workout_sets' && w.row.type !== 'warmup'
      ? { ...w, row: { ...w.row, target_weight_kg: targetKg, target_reps: w.row.reps } }
      : w,
  );
}

async function phone(writes: LocalWrite[]) {
  const p = await workoutPhone(new ManualClock());
  await p.seed(writes);
  await p.live.load();
  return p;
}

const benchSets = (p: WorkoutPhone) => {
  const s = p.live.getSnapshot().session!;
  return setsOf(s, exercisesOf(s)[0]!.id);
};

describe('Start from a routine with progression', () => {
  it('moves the weight up by the lb increment, rounded to the lb step, with the reason on each set', async () => {
    const p = await phone([...lbLinear(), ...lastWeeksBench()]);
    await p.live.startRoutine(IDS.routine);
    const sets = benchSets(p);
    // 100 kg is 220.46 lb, on the 5 lb step 220; +5 lb. 90 kg (198.4 lb) → 200 → 205.
    expect(sets.map((s) => [lb(s.target_weight_kg), s.target_reps])).toEqual([
      [225, 5],
      [225, 5],
      [205, 8],
    ]);
    expect(sets.map((s) => s.target_reason)).toEqual([
      '+5 lb: hit 5/5/8 last time',
      '+5 lb: hit 5/5/8 last time',
      '+5 lb: hit 5/5/8 last time',
    ]);
    // Stored with the set, so it syncs and the next session can judge this one by it.
    const stored = (await p.rows('fit_workout_sets')).filter((r) => sets.some((s) => s.id === r.id));
    expect(stored.map((r) => r.target_reason)).toEqual(sets.map((s) => s.target_reason));
    // Exercises without a rule keep the routine's values.
    const row = setsOf(p.live.getSnapshot().session!, exercisesOf(p.live.getSnapshot().session!)[1]!.id);
    expect(row.map((s) => [s.target_weight_kg, s.target_reps, s.target_reason])).toEqual([
      [60, 10, ROUTINE_TARGET_REASON],
      [60, 10, ROUTINE_TARGET_REASON],
    ]);
  });

  it('judges last time by the targets it was planned with: lighter than planned is a miss', async () => {
    // Reps were all there, but at 100 kg against a 105 kg plan: no weight added.
    const p = await phone([...lbLinear(), ...benchPlannedAt(105)]);
    await p.live.startRoutine(IDS.routine);
    const sets = benchSets(p);
    expect(sets.map((s) => s.target_weight_kg)).toEqual([100, 100, 90]);
    expect(sets[0]!.target_reason).toBe('same weight: missed 5/5/8 last time (stall 1 of 3)');
  });

  it('deloads after three misses in a row at the same weight', async () => {
    const weeks = [17, 10, 3].map((back, i): LocalWrite[] =>
      benchPlannedAt(105).map((w) => {
        if (w.op !== 'upsert') return w;
        const id = (x: unknown) => `${String(x)}-${i}`;
        if (w.table === 'fit_workouts') {
          const day = `2026-11-${String(30 - back).padStart(2, '0')}`;
          return {
            ...w,
            row: {
              ...w.row,
              id: id(w.row.id),
              local_date: day,
              started_at: `${day}T08:00:00.000Z`,
              ended_at: `${day}T09:00:00.000Z`,
            },
          };
        }
        if (w.table === 'fit_workout_exercises')
          return { ...w, row: { ...w.row, id: id(w.row.id), workout_id: id(w.row.workout_id) } };
        return {
          ...w,
          row: { ...w.row, id: id(w.row.id), workout_exercise_id: id(w.row.workout_exercise_id) },
        };
      }),
    );
    const p = await phone([...lbLinear(), ...weeks.flat()]);
    await p.live.startRoutine(IDS.routine);
    const sets = benchSets(p);
    // 220 lb less 10% is 198, on the 5 lb step 200.
    expect(lb(sets[0]!.target_weight_kg)).toBe(200);
    expect(sets[0]!.target_reason).toBe('deload −10%: stalled 3×');
  });

  it('records the schedule slot, and the session in progress never counts as history', async () => {
    const p = await phone([...lbLinear(), ...lastWeeksBench()]);
    await p.live.startRoutine(IDS.routine, { slot: 2 });
    expect(p.live.getSnapshot().session!.workout.schedule_slot).toBe('2');
    expect((await p.rows('fit_workouts')).find((w) => w.ended_at === null)!.schedule_slot).toBe('2');
    // Planning again now (the live session is open, nothing in it done) still plans from last week.
    const plan = p.live.planFor(IDS.routine);
    expect(lb(plan[0]!.sets[0]!.weight_kg)).toBe(225);
  });

  it('the finish summary shows the next session’s targets, from this one', async () => {
    const p = await phone([...lbLinear(), ...lastWeeksBench()]);
    await p.live.startRoutine(IDS.routine);
    for (const s of benchSets(p)) await p.live.toggleSet(s.id);
    const done = await p.live.finish({ title: 'Push A', notes: null });
    const bench = done!.next![0]!;
    expect(bench.title).toBe('Bench Press (Barbell)');
    expect(bench.sets.map((s) => [lb(s.weight_kg), s.reps, s.reason])).toEqual([
      [230, 5, '+5 lb: hit 5/5/8 last time'],
      [230, 5, '+5 lb: hit 5/5/8 last time'],
      [210, 8, '+5 lb: hit 5/5/8 last time'],
    ]);
    expect(p.live.getSnapshot().finished?.next).toEqual(done!.next);
  });

  it('with the progression module off, targets are the routine’s own', async () => {
    const writes = lbLinear().map((w) =>
      w.op === 'upsert' && w.table === 'fit_settings'
        ? { ...w, row: { ...w.row, modules: { progression: false } } }
        : w,
    );
    const p = await phone([...writes, ...lastWeeksBench()]);
    await p.live.startRoutine(IDS.routine);
    expect(benchSets(p).map((s) => [s.target_weight_kg, s.target_reason])).toEqual([
      [100, ROUTINE_TARGET_REASON],
      [100, ROUTINE_TARGET_REASON],
      [90, ROUTINE_TARGET_REASON],
    ]);
  });
});

describe('progressionTargetFn', () => {
  it('without a rule or routine weight repeats last time', () => {
    const t = progressionTargetFn({
      routineExercise: {
        id: 're',
        routine_id: 'r',
        exercise_id: 'bench',
        alternates: [],
        position: 0,
        superset_group: null,
        rest_seconds: null,
        notes: null,
        progression: null,
      },
      routineSets: [
        {
          id: 'rs',
          routine_exercise_id: 're',
          position: 0,
          type: 'normal',
          reps_min: null,
          reps_max: 8,
          weight_kg: null,
          duration_s: null,
          distance_m: null,
          rpe_target: null,
          rir_target: null,
        },
      ],
      exercise: undefined,
      history: [
        {
          id: 'w',
          title: 'W',
          started_at: '2026-11-01T08:00:00Z',
          ended_at: '2026-11-01T09:00:00Z',
          local_date: '2026-11-01',
          exercises: [
            {
              exercise_id: 'bench',
              title: 'Bench',
              position: 0,
              sets: [
                {
                  id: 's',
                  type: 'normal',
                  position: 0,
                  weight_kg: 80,
                  reps: 8,
                  duration_s: null,
                  distance_m: null,
                },
              ],
            },
          ],
        },
      ],
      prefs: DEFAULT_PREFS,
    });
    expect(t).toEqual([{ weight_kg: 80, reps: 8, reason: LAST_TIME_REASON }]);
  });

  it('routinePlan with no routine exercises is empty', () => {
    expect(
      routinePlan({
        routine: { id: 'r', folder_id: null, title: 'R', notes: null, position: 0 },
        routineExercises: [],
        routineSets: [],
        library: new Map(),
        history: [],
        prefs: DEFAULT_PREFS,
      }),
    ).toEqual([]);
  });
});
