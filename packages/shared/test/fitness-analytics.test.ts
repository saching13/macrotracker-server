import { describe, expect, it } from 'vitest';
import {
  RECOVERY,
  bucketStart,
  epley,
  exerciseRecords,
  longestWeekStreak,
  muscleRecovery,
  personalRecords,
  reportRange,
  statsContext,
  statsTrend,
  strengthLevel,
  totalsOf,
  weekStartOf,
  weekStreak,
  workoutTotals,
  type ExerciseInfo,
  type LoggedSet,
  type LoggedWorkout,
  type SetType,
} from '../src/fitness/index.js';

const EX: Record<string, ExerciseInfo> = {
  bench: { title: 'Bench', type: 'weight_reps', primary_muscle: 'chest', secondary_muscles: ['triceps'] },
  pullup: {
    title: 'Pull up',
    type: 'bodyweight_reps',
    primary_muscle: 'lats',
    secondary_muscles: ['biceps'],
  },
  dip: {
    title: 'Assisted dip',
    type: 'bodyweight_assisted_reps',
    primary_muscle: 'triceps',
    secondary_muscles: [],
  },
  squat: { title: 'Squat', type: 'weight_reps', primary_muscle: 'quadriceps', secondary_muscles: [] },
};

let n = 0;
const set = (type: SetType, weight_kg: number | null, reps: number | null): LoggedSet => ({
  id: `s${++n}`,
  type,
  position: n,
  weight_kg,
  reps,
  duration_s: null,
  distance_m: null,
});

function workout(
  id: string,
  local_date: string,
  exercises: [string, LoggedSet[]][],
  started_at = `${local_date}T10:00:00Z`,
  ended_at: string | null = `${local_date}T11:00:00Z`,
): LoggedWorkout {
  return {
    id,
    title: id,
    started_at,
    ended_at,
    local_date,
    exercises: exercises.map(([exercise_id, sets], position) => ({
      exercise_id,
      title: exercise_id,
      position,
      sets,
    })),
  };
}

const ctx = statsContext({ exercises: EX, body_weights: [{ date: '2026-01-01', weight_kg: 80 }] });

describe('volume and e1RM', () => {
  it('Epley for 1–12 reps; a single is itself', () => {
    expect(epley(100, 1)).toBe(100);
    expect(epley(100, 5)).toBeCloseTo(116.667, 3);
    expect(epley(100, 12)).toBeCloseTo(140, 9);
    expect(epley(100, 13)).toBeNull();
    expect(epley(0, 5)).toBeNull();
  });

  it('counts working sets only; weights are totals; body weight for bodyweight exercises', () => {
    const w = workout('a', '2026-02-01', [
      ['bench', [set('warmup', 40, 10), set('normal', 100, 5), set('dropset', 60, 10)]],
      ['pullup', [set('normal', null, 10), set('normal', 10, 5)]],
      ['dip', [set('normal', 30, 10)]],
    ]);
    // bench 500 + 600; pull-ups 80×10 + 90×5; dips (80 − 30)×10.
    expect(workoutTotals(w, ctx)).toEqual({
      workouts: 1,
      duration_s: 3600,
      volume_kg: 500 + 600 + 800 + 450 + 500,
      sets: 5,
      reps: 40,
    });
  });

  it('without a weigh-in, body weight counts as 0', () => {
    const bare = statsContext({ exercises: EX });
    const w = workout('a', '2026-02-01', [['pullup', [set('normal', 10, 5)]]]);
    expect(workoutTotals(w, bare).volume_kg).toBe(50);
  });

  it('lifetime volume is the sum of the sessions', () => {
    const ws = [
      workout('a', '2026-02-01', [['bench', [set('normal', 100, 5)]]]),
      workout('b', '2026-02-03', [
        ['bench', [set('normal', 102.5, 5)]],
        ['pullup', [set('normal', null, 8)]],
      ]),
    ];
    const sum = ws.reduce((t, w) => t + workoutTotals(w, ctx).volume_kg, 0);
    expect(totalsOf(ws, ctx).volume_kg).toBe(sum);
  });
});

describe('records', () => {
  const ws = [
    workout('a', '2026-02-01', [['bench', [set('warmup', 120, 1), set('normal', 100, 5)]]]),
    workout('b', '2026-02-03', [['bench', [set('normal', 100, 5)]]]),
    workout('c', '2026-02-05', [['bench', [set('normal', 105, 3)]]]),
  ];

  it('the first session is the baseline; a tie is no PR; warm-ups never count', () => {
    const prs = personalRecords(ws, ctx);
    expect(prs.get('a')).toEqual([]);
    expect(prs.get('b')).toEqual([]);
    expect(prs.get('c')!.map((p) => p.kind)).toEqual(['heaviest']);
  });

  it('follow the sets: deleting the record session hands the record back', () => {
    expect(exerciseRecords('bench', ws, ctx).records.heaviest!.workout_id).toBe('c');
    const without = ws.filter((w) => w.id !== 'c');
    expect(exerciseRecords('bench', without, ctx).records.heaviest).toMatchObject({
      workout_id: 'a',
      value: 100,
    });
  });

  it('are judged by start instant, not by list order', () => {
    const prs = personalRecords([...ws].reverse(), ctx);
    expect(prs.get('c')!.map((p) => p.kind)).toEqual(['heaviest']);
  });
});

describe('weeks and streaks', () => {
  it('a Sunday 23:30 workout stays in its week for both week starts', () => {
    // 2026-11-01 is a Sunday; the workout started 04:30 UTC on Monday.
    const late = workout(
      'late',
      '2026-11-01',
      [['bench', [set('normal', 100, 5)]]],
      '2026-11-01T23:30:00-05:00',
    );
    expect(weekStartOf('2026-11-01', 'mon')).toBe('2026-10-26');
    expect(weekStartOf('2026-11-01', 'sun')).toBe('2026-11-01');
    for (const weekStart of ['mon', 'sun'] as const) {
      const c = statsContext({ exercises: EX, week_start: weekStart });
      const points = statsTrend([late], c, 'workouts', 'week', { from: '2026-10-26', to: '2026-11-08' });
      expect(points.find((p) => p.value === 1)!.start).toBe(bucketStart('2026-11-01', 'week', weekStart));
    }
  });

  it('counts consecutive weeks; the current week does not break it yet', () => {
    const dates = ['2026-11-02', '2026-11-10', '2026-11-17', '2026-11-25'];
    expect(weekStreak(dates, '2026-11-26', 'mon')).toBe(4);
    expect(weekStreak(dates, '2026-12-01', 'mon')).toBe(4); // nothing yet this week
    expect(weekStreak(dates, '2026-12-08', 'mon')).toBe(0); // a whole week missed
    expect(longestWeekStreak([...dates, '2026-12-20'], 'mon')).toBe(4);
  });

  it('report periods', () => {
    expect(reportRange('month', '2024-03-15')).toEqual({
      current: { from: '2024-03-01', to: '2024-03-31' },
      previous: { from: '2024-02-01', to: '2024-02-29' },
    });
    expect(reportRange('year', '2026-01-01').previous).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });
});

describe('recovery', () => {
  const heavy = workout(
    'heavy',
    '2026-03-01',
    [['squat', Array.from({ length: 10 }, () => set('normal', 100, 5))]],
    '2026-03-01T17:00:00Z',
    '2026-03-01T18:00:00Z',
  );
  const light = workout(
    'light',
    '2026-03-01',
    [['bench', Array.from({ length: 3 }, () => set('normal', 60, 10))]],
    '2026-03-01T17:00:00Z',
    '2026-03-01T18:00:00Z',
  );
  const score = (muscle: string, now: string) =>
    muscleRecovery([heavy, light], ctx, now).find((m) => m.muscle === muscle)!.score;

  it('a muscle trained heavily yesterday scores low and recovers over the following days', () => {
    const days = [1, 2, 3, 5, 7].map((d) => score('quadriceps', `2026-03-0${1 + d}T18:00:00Z`));
    expect(days[0]).toBeLessThan(40);
    for (let i = 1; i < days.length; i++) expect(days[i]!).toBeGreaterThan(days[i - 1]!);
    expect(days.at(-1)).toBe(100);
  });

  it('10 sets take longer to clear than 3', () => {
    const at = '2026-03-03T18:00:00Z';
    expect(score('quadriceps', at)).toBeLessThan(score('chest', at));
  });

  it('untrained muscles and a week off score 100; later workouts are ignored', () => {
    expect(score('lats', '2026-03-02T18:00:00Z')).toBe(100);
    expect(score('quadriceps', `2026-03-08T18:00:00Z`)).toBe(100);
    expect(score('quadriceps', '2026-02-28T18:00:00Z')).toBe(100);
    expect(RECOVERY.window_h).toBe(168);
  });
});

describe('strength level', () => {
  const ws = [workout('a', '2026-04-01', [['bench', [set('normal', 100, 1)]]])];

  it('compares the best e1RM to bodyweight multiples', () => {
    const r = strengthLevel('bench', 'bench', ws, ctx, { sex: 'male', birth_date: '1996-01-01' });
    // 100 kg at 80 kg body weight = 1.25×: past intermediate (1×), short of advanced (1.5× = 120 kg).
    expect(r).toMatchObject({
      level: 'intermediate',
      ratio: 1.25,
      age: 30,
      next: { level: 'advanced', kg: 120 },
    });
  });

  it('eases from 40, and needs a sex and a weigh-in', () => {
    const older = strengthLevel('bench', 'bench', ws, ctx, { sex: 'male', birth_date: '1976-01-01' });
    expect(older.thresholds[2]!.kg).toBeCloseTo(80 * 0.9, 9);
    expect(strengthLevel('bench', 'bench', ws, ctx, { sex: null, birth_date: null }).level).toBeNull();
    const noWeight = statsContext({ exercises: EX });
    expect(
      strengthLevel('bench', 'bench', ws, noWeight, { sex: 'female', birth_date: null }).thresholds,
    ).toEqual([]);
  });
});
