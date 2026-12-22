import {
  type ChartMetric,
  type ChartPoint,
  type DateRange,
  type Distribution,
  type ExerciseRecords,
  type LoggedWorkout,
  type MainExercise,
  type MuscleGroup,
  type MuscleRecovery,
  type MuscleSeries,
  type MuscleSets,
  type Overview,
  type RecordKind,
  type Report,
  type ReportPeriod,
  type SetType,
  type StatBucket,
  type StrengthResult,
  type TrendMetric,
  type BucketPoint,
  dataRange,
  epley,
  exerciseChart,
  exerciseRecords,
  exerciseSessions,
  mainExercises,
  muscleDistribution,
  muscleRecovery,
  muscleSetSeries,
  previousRange,
  statsOverview,
  statsTrend,
  strengthLevel,
  trainingReport,
} from '@macrotracker/shared';
import { liftOf, type StatsData } from './data';

/*
 * What the server's FitnessStatsService answers, call for call, over the
 * phone's data: the same shared functions, given the same workouts. Keep
 * these in step with apps/api/src/services/fitness-stats.ts.
 */

export const overview = (d: StatsData, today: string): Overview => statsOverview(d.workouts, d.ctx, today);

export const trend = (
  d: StatsData,
  metric: TrendMetric,
  bucket: StatBucket,
  range: DateRange,
): BucketPoint[] => statsTrend(d.workouts, d.ctx, metric, bucket, range);

export const muscleSets = (
  d: StatsData,
  bucket: StatBucket,
  range: DateRange,
  muscles?: readonly MuscleGroup[],
): MuscleSeries[] => muscleSetSeries(d.workouts, d.ctx, bucket, range, muscles);

/** The range's distribution and the same number of days just before it. */
export function distribution(
  d: StatsData,
  range: DateRange,
): { current: Distribution; previous: Distribution } {
  return {
    current: muscleDistribution(d.workouts, d.ctx, range),
    previous: muscleDistribution(d.workouts, d.ctx, previousRange(range)),
  };
}

/** Effective sets per muscle over the range, most first (the body graph's Volume; for 7 days, the overview's). */
export const muscleSetTotals = (d: StatsData, range: DateRange): MuscleSets[] =>
  muscleDistribution(d.workouts, d.ctx, range).muscles.map(({ muscle, sets }) => ({ muscle, sets }));

/** The first day with a workout, or null with none. */
export const firstWorkoutDate = (d: StatsData): string | null =>
  d.workouts.reduce<string | null>((lo, w) => (lo === null || w.local_date < lo ? w.local_date : lo), null);

/**
 * Days in the range each muscle was trained (the body graph's Frequency):
 * the shared distribution of each day, counting the days a muscle got sets.
 */
export function trainedDays(d: StatsData, range: DateRange): Map<MuscleGroup, number> {
  const byDate = new Map<string, LoggedWorkout[]>();
  for (const w of d.workouts) {
    if (w.local_date < range.from || w.local_date > range.to) continue;
    const day = byDate.get(w.local_date);
    if (day) day.push(w);
    else byDate.set(w.local_date, [w]);
  }
  const out = new Map<MuscleGroup, number>();
  for (const [date, day] of byDate) {
    for (const m of muscleDistribution(day, d.ctx, { from: date, to: date }).muscles) {
      if (m.sets > 0) out.set(m.muscle, (out.get(m.muscle) ?? 0) + 1);
    }
  }
  return out;
}

/** Most-logged exercises; a side of the range left out is the data's. */
export function topExercises(d: StatsData, range: Partial<DateRange>, limit = 10): MainExercise[] {
  const r = dataRange(d.workouts, range);
  return r ? mainExercises(d.workouts, d.ctx, r, limit) : [];
}

/** How far back recovery looks for "last trained", as the server loads it. */
export const RECOVERY_LOOKBACK_DAYS = 60;

export function recovery(d: StatsData, now: string): MuscleRecovery[] {
  const t = Date.parse(now);
  const since = t - RECOVERY_LOOKBACK_DAYS * 86_400_000;
  const ws = d.workouts.filter((w) => {
    const s = Date.parse(w.started_at);
    return s >= since && s <= t;
  });
  return muscleRecovery(ws, d.ctx, now);
}

export const report = (d: StatsData, period: ReportPeriod, date: string): Report =>
  trainingReport(d.workouts, d.ctx, period, date, d.prs());

// ── One exercise ──

export const records = (d: StatsData, exerciseId: string): ExerciseRecords =>
  exerciseRecords(exerciseId, d.workouts, d.ctx);

export const chart = (
  d: StatsData,
  exerciseId: string,
  metric: ChartMetric,
  range: { from?: string; to?: string } = {},
): ChartPoint[] => exerciseChart(exerciseId, metric, d.workouts, d.ctx, range);

export function strength(d: StatsData, exerciseId: string): StrengthResult {
  const profile = d.sources.profile;
  return strengthLevel(exerciseId, liftOf(d.exercises.get(exerciseId)), d.workouts, d.ctx, {
    sex: profile?.sex ?? null,
    birth_date: profile?.birth_date ?? null,
  });
}

export interface HistorySet {
  id: string;
  position: number;
  type: SetType;
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
  rpe: number | null;
  rir: number | null;
  e1rm_kg: number | null;
}

export interface HistorySession {
  workout_id: string;
  title: string;
  local_date: string;
  started_at: string;
  sets: HistorySet[];
  volume_kg: number;
  best_e1rm_kg: number | null;
  prs: RecordKind[];
}

/** Every session of the exercise, newest first (`GET exercises/:id/history` without paging). */
export function exerciseHistory(d: StatsData, exerciseId: string): HistorySession[] {
  const prs = d.prs();
  const type = d.ctx.info(exerciseId).type;
  const key = (w: { local_date: string; started_at: string; id: string }) =>
    [w.local_date, Date.parse(w.started_at), w.id] as const;
  const before = (a: ReturnType<typeof key>, b: ReturnType<typeof key>) =>
    a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];
  return exerciseSessions(exerciseId, d.workouts, d.ctx)
    .sort((a, b) => (before(key(a.workout), key(b.workout)) ? 1 : -1))
    .map((s) => ({
      workout_id: s.workout.id,
      title: s.workout.title,
      local_date: s.workout.local_date,
      started_at: s.workout.started_at,
      sets: s.sets.map((x) => ({
        id: x.id,
        position: x.position,
        type: x.type,
        weight_kg: x.weight_kg,
        reps: x.reps,
        duration_s: x.duration_s,
        distance_m: x.distance_m,
        rpe: x.rpe ?? null,
        rir: x.rir ?? null,
        e1rm_kg: type === 'weight_reps' && x.type !== 'warmup' ? epley(x.weight_kg, x.reps) : null,
      })),
      volume_kg: s.volume_kg,
      best_e1rm_kg: s.bests.e1rm?.value ?? null,
      prs: (prs.get(s.workout.id) ?? []).filter((p) => p.exercise_id === exerciseId).map((p) => p.kind),
    }));
}
