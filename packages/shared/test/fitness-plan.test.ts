import { describe, expect, it } from 'vitest';
import {
  ROUTINE_TARGET_REASON,
  nextSession,
  progressionTargets,
  recentSessions,
  stallCount,
  weeklySessions,
  type LoggedWorkout,
  type PlannedSet,
  type ProgressionWorkout,
} from '../src/fitness/index.js';
import type { Progression } from '../src/sync/fitness-rows.js';

const linear: Progression = {
  rule: 'linear',
  increment: 2.5,
  increment_unit: 'kg',
  stall_limit: 3,
  deload_percent: 10,
};
const kg = { unit: 'kg' as const, step: { step: 2.5, stepUnit: 'kg' as const } };
const planned = (n: number, reps: number): PlannedSet[] =>
  Array.from({ length: n }, () => ({
    type: 'normal',
    reps_min: null,
    reps_max: reps,
    weight_kg: null,
    duration_s: null,
  }));

function session(id: string, day: number, sets: [number, number][], ended = true): ProgressionWorkout {
  const at = new Date(Date.UTC(2026, 10, day, 17)).toISOString();
  return {
    id,
    started_at: at,
    ended_at: ended ? at : null,
    exercises: [
      {
        exercise_id: 'bench',
        position: 0,
        sets: sets.map(([w, r], i) => ({
          type: 'normal',
          position: i,
          weight_kg: w,
          reps: r,
          duration_s: null,
          distance_m: null,
          target_reps: 8,
        })),
      },
    ],
  };
}

const targets = (history: ProgressionWorkout[], before?: { id: string; started_at: string }) =>
  progressionTargets({
    routineExercise: { exercise_id: 'bench', progression: linear },
    routineSets: planned(3, 8),
    history,
    prefs: kg,
    before,
  });

describe('progression engine', () => {
  it('gives the plan’s reasons: a hit adds weight, three stalls deload', () => {
    const hit = targets([
      session('a', 1, [
        [80, 8],
        [80, 8],
        [80, 8],
      ]),
    ]);
    expect(hit.map((t) => [t.weight_kg, t.reps, t.reason])).toEqual(
      Array(3).fill([82.5, 8, '+2.5 kg: hit 3×8 last time']),
    );
    const stalled = targets([
      session('a', 1, [
        [100, 8],
        [100, 7],
        [100, 6],
      ]),
      session('b', 2, [
        [100, 8],
        [100, 7],
        [100, 6],
      ]),
      session('c', 3, [
        [100, 8],
        [100, 8],
        [100, 7],
      ]),
    ]);
    expect(stalled[0]).toEqual({
      weight_kg: 90,
      reps: 8,
      duration_s: null,
      reason: 'deload −10%: stalled 3×',
    });
  });

  it('never adds weight after missed reps', () => {
    const t = targets([
      session('a', 1, [
        [80, 8],
        [80, 8],
        [80, 7],
      ]),
    ]);
    expect(t.every((x) => x.weight_kg === 80)).toBe(true);
    expect(t[0]!.reason).toBe('same weight: missed 3×8 last time (stall 1 of 3)');
  });

  it('looks only at completed workouts before the one being planned', () => {
    const history = [
      session('a', 1, [
        [80, 8],
        [80, 8],
        [80, 8],
      ]),
      session('b', 3, [
        [200, 1],
        [200, 1],
        [200, 1],
      ]),
      session('live', 4, [[300, 1]], false),
    ];
    expect(recentSessions('bench', history)).toHaveLength(2);
    expect(recentSessions('bench', history, { id: 'b', started_at: history[1]!.started_at })).toHaveLength(1);
    expect(targets(history, { id: 'b', started_at: history[1]!.started_at })[0]!.weight_kg).toBe(82.5);
  });

  it('counts stalls only at the weight last used', () => {
    const plan = planned(1, 8);
    const s = (w: number, r: number) => [
      { type: 'normal' as const, position: 0, weight_kg: w, reps: r, duration_s: null, distance_m: null },
    ];
    // Newest first: a miss at 90 after misses at 100 is one stall.
    expect(stallCount(linear, plan, [s(90, 7), s(100, 7), s(100, 7)])).toBe(1);
    expect(stallCount(linear, plan, [s(100, 7), s(100, 7), s(100, 8), s(100, 7)])).toBe(2);
  });

  it('judges a timed set against the duration it was planned with, so one deload doesn’t cascade', () => {
    const time: Progression = {
      rule: 'time',
      increment: 5,
      increment_unit: 's',
      stall_limit: 2,
      deload_percent: 20,
    };
    const plank: PlannedSet[] = [
      { type: 'normal', reps_min: null, reps_max: null, weight_kg: null, duration_s: 60 },
    ];
    const held = (id: string, day: number, d: number): ProgressionWorkout => ({
      id,
      started_at: new Date(Date.UTC(2026, 10, day, 17)).toISOString(),
      ended_at: new Date(Date.UTC(2026, 10, day, 18)).toISOString(),
      exercises: [
        {
          exercise_id: 'plank',
          position: 0,
          sets: [
            { type: 'normal', position: 0, weight_kg: null, reps: null, duration_s: d, distance_m: null },
          ],
        },
      ],
    });
    const plan = (history: ProgressionWorkout[]) =>
      progressionTargets({
        routineExercise: { exercise_id: 'plank', progression: time },
        routineSets: plank,
        history,
        prefs: kg,
      })[0]!;
    const stalled = [held('a', 1, 40), held('b', 2, 40)];
    expect(plan(stalled)).toMatchObject({ duration_s: 48, reason: 'deload −20%: stalled 2×' });
    // Held the deloaded 48 s: a hit, not a third stall at 60 s.
    expect(plan([...stalled, held('c', 3, 48)])).toMatchObject({ duration_s: 53 });
    // Missed the 48 s: the count starts again at the new duration.
    expect(plan([...stalled, held('c', 3, 45)])).toMatchObject({
      duration_s: 48,
      reason: 'same time: missed 1×48 s last time (stall 1 of 2)',
    });
    const sets = (d: number) => [
      { type: 'normal' as const, position: 0, weight_kg: null, reps: null, duration_s: d, distance_m: null },
    ];
    expect(stallCount(time, plank, [sets(45), sets(40), sets(40)])).toBe(1);
  });

  it('moves a double progression up only when each set reaches the top of its own range', () => {
    const double: Progression = { ...linear, rule: 'double' };
    const range = (min: number, max: number): PlannedSet => ({
      type: 'normal',
      reps_min: min,
      reps_max: max,
      weight_kg: null,
      duration_s: null,
    });
    const plan = [range(8, 12), range(8, 12), range(6, 10)];
    const run = (reps: number[]) =>
      progressionTargets({
        routineExercise: { exercise_id: 'bench', progression: double },
        routineSets: plan,
        history: [
          session(
            'a',
            1,
            reps.map((r) => [60, r]),
          ),
        ],
        prefs: kg,
      }).map((t) => [t.weight_kg, t.reps]);
    expect(run([12, 12, 10])).toEqual([
      [62.5, 8],
      [62.5, 8],
      [62.5, 6],
    ]);
    expect(run([12, 11, 10])).toEqual([
      [60, 12],
      [60, 12],
      [60, 10],
    ]);
  });

  it('keeps the routine’s values the first time', () => {
    const t = progressionTargets({
      routineExercise: { exercise_id: 'bench', progression: linear },
      routineSets: [{ type: 'normal', reps_min: 6, reps_max: 8, weight_kg: 60, duration_s: null }],
      history: [],
      prefs: kg,
    });
    expect(t).toEqual([{ weight_kg: 60, reps: 8, duration_s: null, reason: ROUTINE_TARGET_REASON }]);
  });

  it('plugs into the mobile app’s TargetFn shape', () => {
    // apps/mobile/src/workout/plan.ts: (input: TargetInput) => {weight_kg, reps, reason}[],
    // with history: LoggedWorkout[] and prefs {unit, step}.
    type MobileTargetFn = (input: {
      routineExercise: { exercise_id: string; progression: Progression | null };
      routineSets: readonly PlannedSet[];
      history: readonly LoggedWorkout[];
      prefs: { unit: 'kg' | 'lb'; step: { step: number; stepUnit: 'kg' | 'lb' } };
    }) => { weight_kg: number | null; reps: number | null; reason: string | null }[];
    const fn: MobileTargetFn = progressionTargets;
    expect(typeof fn).toBe('function');
  });
});

describe('schedule', () => {
  const weekly = {
    mode: 'weekly' as const,
    slots: [
      { slot: 1, routine_id: 'push' },
      { slot: 4, routine_id: 'pull' },
    ],
  };

  it('lists the coming weekly sessions with moves applied', () => {
    const list = weeklySessions(
      {
        schedule: weekly,
        moves: [{ from_date: '2026-12-10', to_date: '2026-12-12' }],
        workouts: [],
        today: '2026-12-07',
      },
      14,
    );
    expect(list.map((s) => [s.date, s.routine_id, s.moved_from])).toEqual([
      ['2026-12-07', 'push', null],
      ['2026-12-12', 'pull', '2026-12-10'],
      ['2026-12-14', 'push', null],
      ['2026-12-17', 'pull', null],
    ]);
  });

  it('moves one date only, never the plan', () => {
    const input = {
      schedule: weekly,
      moves: [{ from_date: '2026-12-10', to_date: '2026-12-11' }],
      workouts: [],
    };
    expect(nextSession({ ...input, today: '2026-12-08' })).toMatchObject({
      date: '2026-12-11',
      routine_id: 'pull',
    });
    // The next week's Thursday is untouched.
    expect(nextSession({ ...input, today: '2026-12-15' })).toMatchObject({
      date: '2026-12-17',
      moved_from: null,
    });
  });

  it('picks the next not-done routine in a rotation', () => {
    const rotation = {
      mode: 'rotation' as const,
      slots: [
        { slot: 0, routine_id: 'a' },
        { slot: 1, routine_id: 'b' },
        { slot: 2, routine_id: 'c' },
      ],
    };
    const done = (routine_id: string, local_date: string) => ({ routine_id, local_date });
    expect(
      nextSession({
        schedule: rotation,
        moves: [],
        workouts: [done('a', '2026-12-01'), done('b', '2026-12-03')],
        today: '2026-12-08',
      }),
    ).toMatchObject({ routine_id: 'c', date: '2026-12-08' });
  });
});
