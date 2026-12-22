import {
  boundedBucketRange,
  dataRange,
  epley,
  exerciseChart,
  exerciseRecords,
  exerciseSessions,
  exerciseTitle,
  mainExercises,
  muscleDistribution,
  muscleRecovery,
  muscleSetSeries,
  personalRecords,
  previousRange,
  reportRange,
  statsOverview,
  statsTrend,
  strengthLevel,
  strengthLiftOf,
  summaryRange,
  trainingCalendar,
  trainingReport,
  trainingSummary,
  weekStreak,
  type BodyWeight,
  type ChartMetric,
  type ExerciseHistory,
  type ExerciseHistoryQuery,
  type FitExercise,
  type LoggedWorkout,
  type MuscleGroup,
  type ReportPeriod,
  type StatBucket,
  type StatsContext,
  type TrendMetric,
  type WeekStart,
} from '@macrotracker/shared';
import { and, eq } from 'drizzle-orm';
import * as s from '../db/schema.js';
import { AppError } from '../errors.js';
import { live } from './engine.js';
import type { Tx } from '../db/client.js';
import { decodeCursor, encodeCursor, type FitnessDataService } from './fitness-data.js';
import { bodyWeights, loadLoggedWorkouts, workoutDates, type LoadOptions } from './fitness-load.js';
import type { SyncActor } from './sync.js';

/**
 * The range of a bucketed series: `dataRange`, then, with a side taken
 * from the data, kept within the accepted dates and the bucket's longest
 * span (from the given side; the latest part with neither given). Explicit
 * ranges are checked by the query schema.
 */
function bucketRange(
  workouts: readonly LoggedWorkout[],
  q: { bucket: StatBucket; from?: string; to?: string },
) {
  const r = dataRange(workouts, q);
  if (!r || (q.from && q.to)) return r;
  return boundedBucketRange(r, q.bucket, q.from ? 'from' : 'to');
}

/** Whether a live workout holds the exercise. */
async function isLogged(tx: Tx, userId: string, exerciseId: string): Promise<boolean> {
  const we = s.fitWorkoutExercises;
  const w = s.fitWorkouts;
  const [row] = await tx
    .select({ id: we.id })
    .from(we)
    .innerJoin(w, and(eq(w.userId, we.userId), eq(w.id, we.workoutId)))
    .where(and(live(we, userId), live(w, userId), eq(we.exerciseId, exerciseId)))
    .limit(1);
  return row !== undefined;
}

const exerciseMissing = () => new AppError(404, 'exercise_not_found', 'No such exercise');

/** How far back recovery looks for "last trained" (the score itself only uses the last week). */
const RECOVERY_LOOKBACK_DAYS = 60;

interface Loaded {
  workouts: LoggedWorkout[];
  ctx: StatsContext;
  library: Map<string, FitExercise>;
  weights: BodyWeight[];
  /** Open only inside the callback. */
  tx: Tx;
}

/**
 * Training statistics over `FitnessDataService`'s data. Each call loads the
 * logged rows it needs in one snapshot and hands them to the pure functions
 * in packages/shared (`stats.ts`, `analytics.ts`, `strength.ts`), so the web
 * and mobile apps compute the same numbers offline. Nothing is cached or
 * stored: records always follow the sets.
 */
export class FitnessStatsService {
  constructor(private readonly data: FitnessDataService) {}

  private async load<T>(
    actor: SyncActor,
    opts: LoadOptions,
    weekStart: WeekStart | undefined,
    fn: (l: Loaded) => T | Promise<T>,
  ): Promise<T> {
    const weights: BodyWeight[] = await bodyWeights(this.data.macro, actor);
    return this.data.read(actor, async (tx) => {
      const workouts = await loadLoggedWorkouts(tx, actor.userId, opts);
      const { ctx, library } = await this.data.statsContextFor(
        tx,
        actor.userId,
        workouts,
        weights,
        weekStart,
        opts.exerciseIds,
      );
      return fn({ workouts, ctx, library, weights, tx });
    });
  }

  /**
   * Loads one exercise's sessions; 404 unless it's in the library or in a
   * logged workout (a deleted custom exercise or a dropped catalog id keeps
   * its history and records, as `GET /records` lists them).
   */
  private async loadExercise<T>(actor: SyncActor, exerciseId: string, fn: (l: Loaded) => T): Promise<T> {
    const exists = await this.data.read(
      actor,
      async (tx) =>
        (await this.data.library(tx, actor.userId, [exerciseId])).has(exerciseId) ||
        (await isLogged(tx, actor.userId, exerciseId)),
    );
    if (!exists) throw exerciseMissing();
    return this.load(actor, { exerciseIds: [exerciseId] }, undefined, fn);
  }

  // ── One exercise ──

  async history(actor: SyncActor, exerciseId: string, q: ExerciseHistoryQuery): Promise<ExerciseHistory> {
    const after = q.cursor ? decodeCursor(q.cursor) : null;
    return this.loadExercise(actor, exerciseId, ({ workouts, ctx }) => {
      const prs = personalRecords(workouts, ctx);
      const type = ctx.info(exerciseId).type;
      // Newest first: local date, then start instant, then id (the feed's order and cursor).
      const key = (w: { local_date: string; started_at: string; id: string }) =>
        [w.local_date, Date.parse(w.started_at), w.id] as const;
      const before = (a: ReturnType<typeof key>, b: ReturnType<typeof key>) =>
        a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];
      const cut = after
        ? key({ local_date: after.localDate, started_at: after.startedAt, id: after.id })
        : null;
      const sessions = exerciseSessions(exerciseId, workouts, ctx)
        .filter((s) => {
          const d = s.workout.local_date;
          return (!q.from || d >= q.from) && (!q.to || d <= q.to) && (!cut || before(key(s.workout), cut));
        })
        .sort((a, b) => (before(key(a.workout), key(b.workout)) ? 1 : -1));
      const page = sessions.slice(0, q.limit);
      return {
        exercise_id: exerciseId,
        sessions: page.map((s) => ({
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
        })),
        next_cursor:
          sessions.length > q.limit
            ? encodeCursor({
                localDate: page.at(-1)!.workout.local_date,
                startedAt: page.at(-1)!.workout.started_at,
                id: page.at(-1)!.workout.id,
              })
            : null,
      };
    });
  }

  async records(actor: SyncActor, exerciseId: string) {
    return this.loadExercise(actor, exerciseId, ({ workouts, ctx }) =>
      exerciseRecords(exerciseId, workouts, ctx),
    );
  }

  async chart(actor: SyncActor, exerciseId: string, q: { metric: ChartMetric; from?: string; to?: string }) {
    return this.loadExercise(actor, exerciseId, ({ workouts, ctx }) => ({
      exercise_id: exerciseId,
      metric: q.metric,
      points: exerciseChart(exerciseId, q.metric, workouts, ctx, q),
    }));
  }

  async strengthLevel(actor: SyncActor, exerciseId: string) {
    const profile = await this.data.macro.profile(actor);
    return this.loadExercise(actor, exerciseId, ({ workouts, ctx, library }) => {
      const x = library.get(exerciseId);
      const lift = strengthLiftOf(x?.catalog_id ?? null);
      return {
        exercise_id: exerciseId,
        ...strengthLevel(exerciseId, lift, workouts, ctx, {
          sex: profile?.sex ?? null,
          birth_date: profile?.birth_date ?? null,
        }),
      };
    });
  }

  /** Every exercise's all-time records, most sessions first. */
  async allRecords(actor: SyncActor) {
    return this.load(actor, {}, undefined, ({ workouts, ctx }) => {
      const ids = [...new Set(workouts.flatMap((w) => w.exercises.map((e) => e.exercise_id)))];
      return {
        exercises: ids
          .map((id) => ({
            ...exerciseRecords(id, workouts, ctx),
            title: exerciseTitle(
              ctx,
              id,
              workouts.findLast((w) => w.exercises.some((e) => e.exercise_id === id)),
            ),
          }))
          .filter((r) => r.sessions > 0)
          .sort((a, b) => b.sessions - a.sessions || a.title.localeCompare(b.title)),
      };
    });
  }

  // ── stats/* ──

  async overview(actor: SyncActor, q: { today: string; week_start?: WeekStart }) {
    // Nothing dated after today counts (as in statsOverview).
    return this.load(actor, { to: q.today }, q.week_start, ({ workouts, ctx }) =>
      statsOverview(workouts, ctx, q.today),
    );
  }

  async trend(
    actor: SyncActor,
    q: { metric: TrendMetric; bucket: StatBucket; from?: string; to?: string; week_start?: WeekStart },
  ) {
    return this.load(actor, { from: q.from, to: q.to }, q.week_start, ({ workouts, ctx }) => {
      const r = bucketRange(workouts, q);
      return {
        metric: q.metric,
        bucket: q.bucket,
        from: r?.from ?? null,
        to: r?.to ?? null,
        points: r ? statsTrend(workouts, ctx, q.metric, q.bucket, r) : [],
      };
    });
  }

  async muscleSets(
    actor: SyncActor,
    q: { muscles?: MuscleGroup[]; bucket: StatBucket; from?: string; to?: string; week_start?: WeekStart },
  ) {
    return this.load(actor, { from: q.from, to: q.to }, q.week_start, ({ workouts, ctx }) => {
      const r = bucketRange(workouts, q);
      return {
        bucket: q.bucket,
        from: r?.from ?? null,
        to: r?.to ?? null,
        series: r ? muscleSetSeries(workouts, ctx, q.bucket, r, q.muscles) : [],
      };
    });
  }

  async distribution(actor: SyncActor, q: { from: string; to: string; compare: 'previous' | 'none' }) {
    const current = { from: q.from, to: q.to };
    const prev = q.compare === 'previous' ? previousRange(current) : null;
    return this.load(actor, { from: prev?.from ?? q.from, to: q.to }, undefined, ({ workouts, ctx }) => ({
      current: muscleDistribution(workouts, ctx, current),
      previous: prev ? muscleDistribution(workouts, ctx, prev) : null,
    }));
  }

  async mainExercises(actor: SyncActor, q: { from?: string; to?: string; limit: number }) {
    return this.load(actor, { from: q.from, to: q.to }, undefined, ({ workouts, ctx }) => {
      const r = dataRange(workouts, q);
      return { exercises: r ? mainExercises(workouts, ctx, r, q.limit) : [] };
    });
  }

  async recovery(actor: SyncActor, q: { now: string }) {
    const since = new Date(Date.parse(q.now) - RECOVERY_LOOKBACK_DAYS * 86_400_000).toISOString();
    return this.load(actor, { since, until: q.now }, undefined, ({ workouts, ctx }) => ({
      now: q.now,
      muscles: muscleRecovery(workouts, ctx, q.now),
    }));
  }

  async report(actor: SyncActor, q: { period: ReportPeriod; date: string; week_start?: WeekStart }) {
    // Everything up to the period's end: PRs look back before the period.
    const end = reportRange(q.period, q.date).current.to;
    return this.load(actor, { to: end }, q.week_start, ({ workouts, ctx }) =>
      trainingReport(workouts, ctx, q.period, q.date),
    );
  }

  // ── Calendar and summary ──

  async calendar(actor: SyncActor, q: { from: string; to: string; week_start?: WeekStart }) {
    return this.load(actor, { from: q.from, to: q.to }, q.week_start, async ({ workouts, ctx, tx }) => ({
      from: q.from,
      to: q.to,
      days: trainingCalendar(workouts, ctx, q),
      streak_weeks: weekStreak(await workoutDates(tx, actor.userId, q.to), q.to, ctx.weekStart),
    }));
  }

  async summary(actor: SyncActor, q: { today: string; weeks: number; week_start?: WeekStart }) {
    // Everything up to today: the streak and PRs look back before the range.
    const { workouts, ctx, weights } = await this.load(actor, { to: q.today }, q.week_start, (l) => l);
    const range = summaryRange(q.today, q.weeks, ctx.weekStart);
    // The diary, through the macro DataService (never queried here directly).
    const days = await this.data.macro.dailyTotals(actor, range.from, range.to);
    return trainingSummary(
      workouts,
      ctx,
      q.today,
      q.weeks,
      days.map((d) => ({ date: d.date, kcal: d.kcal, protein_g: d.protein_g, partial: d.partial })),
      weights,
    );
  }
}
