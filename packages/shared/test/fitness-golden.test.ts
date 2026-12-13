import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CHART_METRICS,
  STAT_BUCKETS,
  TREND_METRICS,
  exerciseChart,
  exerciseRecords,
  mainExercises,
  muscleDistribution,
  muscleRecovery,
  muscleSetSeries,
  personalRecords,
  previousRange,
  statsContext,
  statsOverview,
  statsTrend,
  strengthLevel,
  trainingCalendar,
  trainingReport,
  trainingSummary,
  workoutTotals,
  type BodyWeight,
  type ExerciseInfo,
  type LoggedWorkout,
  type NutritionDay,
  type WeekStart,
} from '../src/fitness/index.js';

/**
 * Golden outputs of the fitness statistics (stats.ts, analytics.ts,
 * strength.ts) for a hand-made history (fixtures/fitness/stats/input.json).
 * They pin the behavior the server, web and mobile apps share. After a
 * deliberate change, regenerate with `make golden-fitness` and review the
 * diff of expected.json in the same commit.
 */
const dir = new URL('../../../fixtures/fitness/stats/', import.meta.url);
const input = JSON.parse(readFileSync(new URL('input.json', dir), 'utf8')) as {
  exercises: Record<string, ExerciseInfo>;
  body_weights: BodyWeight[];
  profile: { sex: string | null; birth_date: string | null };
  nutrition: NutritionDay[];
  query: { today: string; now: string; from: string; to: string };
  workouts: LoggedWorkout[];
};

function compute(weekStart: WeekStart) {
  const ctx = statsContext({
    exercises: input.exercises,
    body_weights: input.body_weights,
    week_start: weekStart,
  });
  const ws = input.workouts;
  const q = input.query;
  const range = { from: q.from, to: q.to };
  const ids = Object.keys(input.exercises);
  const recoveryAt = (now: string) => muscleRecovery(ws, ctx, now).filter((m) => m.last_trained_at !== null);
  return {
    workouts: Object.fromEntries(
      ws.map((w) => [w.id, { totals: workoutTotals(w, ctx), prs: personalRecords(ws, ctx).get(w.id) }]),
    ),
    records: Object.fromEntries(ids.map((id) => [id, exerciseRecords(id, ws, ctx)])),
    charts: Object.fromEntries(
      ['bench', 'pullup', 'plank', 'run'].map((id) => [
        id,
        Object.fromEntries(CHART_METRICS.map((m) => [m, exerciseChart(id, m, ws, ctx)])),
      ]),
    ),
    strength: Object.fromEntries(
      [
        ['bench', 'bench'],
        ['squat', 'squat'],
        ['deadlift', 'deadlift'],
        ['curl', null],
      ].map(([id, lift]) => [id, strengthLevel(id!, lift as 'bench' | null, ws, ctx, input.profile)]),
    ),
    overview: statsOverview(ws, ctx, q.today),
    trend: Object.fromEntries(
      STAT_BUCKETS.map((b) => [
        b,
        Object.fromEntries(TREND_METRICS.map((m) => [m, statsTrend(ws, ctx, m, b, range)])),
      ]),
    ),
    muscle_sets: muscleSetSeries(ws, ctx, 'week', range),
    distribution: {
      current: muscleDistribution(ws, ctx, { from: '2026-11-01', to: '2026-12-31' }),
      previous: muscleDistribution(ws, ctx, previousRange({ from: '2026-11-01', to: '2026-12-31' })),
    },
    main_exercises: mainExercises(ws, ctx, range),
    calendar: trainingCalendar(ws, ctx, range),
    recovery: {
      now: recoveryAt(q.now),
      next_day: recoveryAt('2026-12-10T08:00:00Z'),
      in_a_week: recoveryAt('2026-12-16T08:00:00Z'),
    },
    report_month: trainingReport(ws, ctx, 'month', '2026-11-15'),
    report_year: trainingReport(ws, ctx, 'year', '2026-06-01'),
    summary: trainingSummary(ws, ctx, q.today, 12, input.nutrition, input.body_weights),
  };
}

const actual = JSON.parse(JSON.stringify({ mon: compute('mon'), sun: compute('sun') })) as unknown;
const expectedUrl = new URL('expected.json', dir);

describe('fitness statistics golden outputs', () => {
  it('match fixtures/fitness/stats/expected.json', () => {
    if (process.env.UPDATE_GOLDEN === '1') {
      writeFileSync(expectedUrl, JSON.stringify(actual, null, 2) + '\n');
    }
    const expected = JSON.parse(readFileSync(expectedUrl, 'utf8')) as unknown;
    expect(actual).toEqual(expected);
  });
});
