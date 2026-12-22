import { z } from 'zod';
import { REPORT_PERIODS, TREND_METRICS } from './analytics.js';
import {
  MAX_BUCKET_SPAN_DAYS,
  MAX_STAT_DATE,
  MIN_STAT_DATE,
  STAT_BUCKETS,
  bucketSpanOk,
  daysBetween,
  isStatDate,
  type StatBucket,
} from './dates.js';
import { MUSCLE_GROUPS, SET_TYPES, WEEK_STARTS } from './enums.js';
import { CHART_METRICS, RECORD_KINDS } from './stats.js';
import { STRENGTH_LEVELS, STRENGTH_LIFTS, STRENGTH_SEXES } from './strength.js';

/**
 * `/fitness/v1` statistics: records, charts, the `stats/*` screens, reports,
 * the calendar and the summary. Everything is derived from the logged sets
 * on each request (records are never stored), in kg, seconds and meters.
 * The server doesn't know the user's timezone, so "today" and "now" are
 * the caller's.
 */

const localDate = z.iso.date();
/** A local date in a query: day arithmetic needs it within MIN_STAT_DATE–MAX_STAT_DATE. */
const queryDate = z.iso.date().refine(isStatDate, `must be between ${MIN_STAT_DATE} and ${MAX_STAT_DATE}`);
const muscle = z.enum(MUSCLE_GROUPS);
const recordKind = z.enum(RECORD_KINDS);
const kg = z.number();

const rangeOk = (q: { from?: string; to?: string }) => !q.from || !q.to || q.from <= q.to;
const range = { from: queryDate.optional(), to: queryDate.optional() };
/** Only once both dates are valid (an object refinement can run after a field failed). */
const both = (q: { from?: unknown; to?: unknown }): q is { from: string; to: string } =>
  typeof q.from === 'string' && typeof q.to === 'string' && isStatDate(q.from) && isStatDate(q.to);
const spanOk = (q: { bucket: StatBucket; from?: string; to?: string }) =>
  !both(q) || q.from > q.to || bucketSpanOk(q.from, q.to, q.bucket);
const spanMessage = {
  message: `range too long for the bucket (at most ${MAX_BUCKET_SPAN_DAYS.week} days of weeks, ${MAX_BUCKET_SPAN_DAYS.month} of months, ${MAX_BUCKET_SPAN_DAYS.year} of years)`,
  path: ['from'],
};
/** The longest distribution range: its comparison period must stay within the accepted dates. */
export const MAX_DISTRIBUTION_SPAN_DAYS = 36_525;
const weekStart = {
  /** The first day of the week; defaults to the active schedule's, else Monday. */
  week_start: z.enum(WEEK_STARTS).optional(),
};

// ── Shared pieces ──

export const fitTotals = z
  .object({
    workouts: z.number().int(),
    /** Live sessions add nothing until they end. */
    duration_s: z.number(),
    volume_kg: kg,
    /** Working sets (warm-ups left out). */
    sets: z.number().int(),
    reps: z.number().int(),
  })
  .meta({ id: 'FitTotals' });

/** A record a workout set: it beat `previous`, the best of every earlier session of the exercise. */
export const workoutPr = z
  .object({
    exercise_id: z.string(),
    kind: recordKind,
    value: z.number(),
    previous: z.number(),
    /** The set that did it; null for session volume. */
    set_id: z.string().nullable(),
  })
  .meta({ id: 'FitWorkoutPr' });

export const listedPr = workoutPr
  .extend({ workout_id: z.string(), local_date: localDate, title: z.string() })
  .meta({ id: 'FitListedPr' });

const bucketPoint = z.object({ start: localDate, value: z.number() }).meta({ id: 'FitBucketPoint' });

const muscleShare = z
  .object({
    muscle,
    sets: z.number(),
    volume_kg: kg,
    workouts: z.number().int(),
    /** Days with a working set for the muscle. */
    days: z.number().int(),
    duration_s: z.number(),
    /** Each value as a share (0–1) of its sum over all muscles. */
    share: z.object({ sets: z.number(), volume: z.number(), workouts: z.number(), duration: z.number() }),
  })
  .meta({ id: 'FitMuscleShare' });

const mainExercise = z
  .object({
    exercise_id: z.string(),
    title: z.string(),
    sessions: z.number().int(),
    sets: z.number().int(),
    volume_kg: kg,
    best_e1rm_kg: kg.nullable(),
    last_date: localDate,
  })
  .meta({ id: 'FitMainExercise' });

// ── Exercise history, records, chart, strength level ──

export const exerciseHistoryQuery = z
  .object({
    ...range,
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine(rangeOk, 'from is after to');
export type ExerciseHistoryQuery = z.infer<typeof exerciseHistoryQuery>;

const historySet = z
  .object({
    id: z.string(),
    position: z.number().int(),
    type: z.enum(SET_TYPES),
    weight_kg: z.number().nullable(),
    reps: z.number().int().nullable(),
    duration_s: z.number().nullable(),
    distance_m: z.number().nullable(),
    rpe: z.number().nullable(),
    rir: z.number().int().nullable(),
    /** Epley, for 1–12 reps on weight-and-reps exercises. */
    e1rm_kg: kg.nullable(),
  })
  .meta({ id: 'FitHistorySet' });

export const exerciseHistory = z
  .object({
    exercise_id: z.string(),
    sessions: z.array(
      z
        .object({
          workout_id: z.string(),
          title: z.string(),
          local_date: localDate,
          started_at: z.string(),
          /** Every set, warm-ups included, in order. */
          sets: z.array(historySet),
          volume_kg: kg,
          best_e1rm_kg: kg.nullable(),
          /** Record kinds this session set. */
          prs: z.array(recordKind),
        })
        .meta({ id: 'FitHistorySession' }),
    ),
    /** Pass back as `?cursor=` for older sessions; null on the last page. */
    next_cursor: z.string().nullable(),
  })
  .meta({ id: 'FitExerciseHistory' });
export type ExerciseHistory = z.infer<typeof exerciseHistory>;

const recordHolder = z
  .object({
    value: z.number(),
    workout_id: z.string(),
    local_date: localDate,
    set_id: z.string().nullable(),
    weight_kg: z.number().nullable(),
    reps: z.number().int().nullable(),
    duration_s: z.number().nullable(),
    distance_m: z.number().nullable(),
  })
  .meta({ id: 'FitRecordHolder' });

const records = z
  .object(
    Object.fromEntries(RECORD_KINDS.map((k) => [k, recordHolder.optional()])) as Record<
      (typeof RECORD_KINDS)[number],
      z.ZodOptional<typeof recordHolder>
    >,
  )
  .meta({ id: 'FitRecords' });

export const exerciseRecordsResponse = z
  .object({
    exercise_id: z.string(),
    sessions: z.number().int(),
    /** Each all-time best, with the workout (and set) it came from; missing kinds don't apply or weren't done. */
    records,
    /** The heaviest weight for exactly each rep count 1–20 that was done. */
    set_records: z.array(
      z
        .object({
          reps: z.number().int(),
          weight_kg: kg,
          workout_id: z.string(),
          local_date: localDate,
          set_id: z.string(),
        })
        .meta({ id: 'FitSetRecord' }),
    ),
  })
  .meta({ id: 'FitExerciseRecords' });
export type ExerciseRecordsResponse = z.infer<typeof exerciseRecordsResponse>;

export const exerciseChartQuery = z
  .object({ metric: z.enum(CHART_METRICS), ...range })
  .refine(rangeOk, 'from is after to');

export const exerciseChartResponse = z
  .object({
    exercise_id: z.string(),
    metric: z.enum(CHART_METRICS),
    /** One point per session that has the metric, oldest first. */
    points: z.array(z.object({ workout_id: z.string(), local_date: localDate, value: z.number() })),
  })
  .meta({ id: 'FitExerciseChart' });

export const strengthLevelResponse = z
  .object({
    exercise_id: z.string(),
    /** Null for exercises without a standard (only the squat, bench press and deadlift have one). */
    lift: z.enum(STRENGTH_LIFTS).nullable(),
    best: z.object({ e1rm_kg: kg, workout_id: z.string(), local_date: localDate }).nullable(),
    body_weight_kg: kg.nullable(),
    sex: z.enum(STRENGTH_SEXES).nullable(),
    age: z.number().int().nullable(),
    ratio: z.number().nullable(),
    level: z.enum(STRENGTH_LEVELS).nullable(),
    thresholds: z.array(z.object({ level: z.enum(STRENGTH_LEVELS), kg })),
    next: z.object({ level: z.enum(STRENGTH_LEVELS), kg }).nullable(),
  })
  .meta({ id: 'FitStrengthLevel' });

/** Every exercise's all-time records. */
export const allRecordsResponse = z
  .object({
    exercises: z.array(exerciseRecordsResponse.extend({ title: z.string() })),
  })
  .meta({ id: 'FitAllRecords' });

// ── stats/* ──

export const overviewQuery = z.object({ today: queryDate, ...weekStart });

export const overviewResponse = z
  .object({
    today: localDate,
    week_start: localDate,
    /** Workouts dated up to today; later-dated ones count nowhere here (nor in `lifetime`). */
    total_workouts: z.number().int(),
    this_week: fitTotals,
    last_7_days: z.object({
      days: z.array(z.object({ date: localDate, workouts: z.number().int(), is_today: z.boolean() })),
      totals: fitTotals,
      /** Effective sets (primary 1, secondary 0.5) per trained muscle, most first. */
      muscles: z.array(z.object({ muscle, sets: z.number() })),
    }),
    /** Consecutive weeks with a workout; the current week doesn't break it until it's over. */
    streak_weeks: z.number().int(),
    lifetime: fitTotals,
  })
  .meta({ id: 'FitStatsOverview' });

export const trendQuery = z
  .object({
    metric: z.enum(TREND_METRICS),
    bucket: z.enum(STAT_BUCKETS).default('week'),
    ...range,
    ...weekStart,
  })
  .refine(rangeOk, 'from is after to')
  .refine(spanOk, spanMessage);

export const trendResponse = z
  .object({
    metric: z.enum(TREND_METRICS),
    bucket: z.enum(STAT_BUCKETS),
    /**
     * The range used: as given; a side left out is the data's first or last
     * workout day (the given side when there are none, for zero-filled
     * buckets), cut to the bucket's longest span from the given side (the
     * latest part when neither is given). Null when neither is given and
     * there are no workouts.
     */
    from: localDate.nullable(),
    to: localDate.nullable(),
    points: z.array(bucketPoint),
  })
  .meta({ id: 'FitStatsTrend' });

const muscleList = z
  .string()
  .max(400)
  .transform((s) => s.split(',').filter(Boolean))
  .pipe(z.array(muscle).max(MUSCLE_GROUPS.length));

export const muscleSetsQuery = z
  .object({
    /** Comma-separated muscle groups; all trained muscles when left out. */
    muscles: muscleList.optional(),
    bucket: z.enum(STAT_BUCKETS).default('week'),
    ...range,
    ...weekStart,
  })
  .refine(rangeOk, 'from is after to')
  .refine(spanOk, spanMessage);

export const muscleSetsResponse = z
  .object({
    bucket: z.enum(STAT_BUCKETS),
    from: localDate.nullable(),
    to: localDate.nullable(),
    series: z.array(z.object({ muscle, points: z.array(bucketPoint) }).meta({ id: 'FitMuscleSeries' })),
  })
  .meta({ id: 'FitStatsMuscleSets' });

export const distributionQuery = z
  .object({
    from: queryDate,
    to: queryDate,
    /** `previous`: also the same number of days just before. */
    compare: z.enum(['previous', 'none']).default('previous'),
  })
  .refine(rangeOk, 'from is after to')
  .refine((q) => !both(q) || q.from > q.to || daysBetween(q.from, q.to) < MAX_DISTRIBUTION_SPAN_DAYS, {
    message: `range too long (at most ${MAX_DISTRIBUTION_SPAN_DAYS} days)`,
    path: ['from'],
  });

const distributionPeriod = z.object({ from: localDate, to: localDate, muscles: z.array(muscleShare) });

export const distributionResponse = z
  .object({ current: distributionPeriod, previous: distributionPeriod.nullable() })
  .meta({ id: 'FitStatsDistribution' });

export const mainExercisesQuery = z
  .object({ ...range, limit: z.coerce.number().int().min(1).max(100).default(10) })
  .refine(rangeOk, 'from is after to');

export const mainExercisesResponse = z
  .object({ exercises: z.array(mainExercise) })
  .meta({ id: 'FitStatsMainExercises' });

export const recoveryQuery = z.object({
  /** The caller's current instant (ISO-8601 with an offset): recovery is hour-sensitive. */
  now: z.iso
    .datetime({ offset: true })
    .refine(
      (t) => !Number.isNaN(Date.parse(t)) && isStatDate(new Date(Date.parse(t)).toISOString().slice(0, 10)),
      {
        message: `must be between ${MIN_STAT_DATE} and ${MAX_STAT_DATE}`,
      },
    ),
});

export const recoveryResponse = z
  .object({
    now: z.string(),
    muscles: z.array(
      z
        .object({
          muscle,
          last_trained_at: z.string().nullable(),
          hours_since: z.number().nullable(),
          recent_sets: z.number(),
          load: z.number(),
          /** 0 (just trained hard) to 100 (fresh). */
          score: z.number().int(),
        })
        .meta({ id: 'FitMuscleRecovery' }),
    ),
  })
  .meta({ id: 'FitStatsRecovery' });

export const reportQuery = z.object({
  period: z.enum(REPORT_PERIODS),
  /** Any day in the month or year. */
  date: queryDate,
  ...weekStart,
});

export const reportResponse = z
  .object({
    period: z.enum(REPORT_PERIODS),
    from: localDate,
    to: localDate,
    totals: fitTotals,
    previous: z.object({ from: localDate, to: localDate, totals: fitTotals }),
    muscles: z.object({ current: z.array(muscleShare), previous: z.array(muscleShare) }),
    prs: z.array(listedPr),
    workout_days: z.array(localDate),
    top_exercises: z.array(mainExercise),
    /** Year reports: each month of the year (empty for months). */
    months: z.array(fitTotals.extend({ start: localDate })),
    busiest_month: localDate.nullable(),
    longest_streak_weeks: z.number().int(),
  })
  .meta({ id: 'FitStatsReport' });

// ── Calendar and summary ──

export const calendarQuery = z
  .object({ from: queryDate, to: queryDate, ...weekStart })
  .refine(rangeOk, 'from is after to');

export const calendarResponse = z
  .object({
    from: localDate,
    to: localDate,
    /** Days with a workout, oldest first. */
    days: z.array(
      z
        .object({
          date: localDate,
          workouts: z.number().int(),
          workout_ids: z.array(z.string()),
          duration_s: z.number(),
          volume_kg: kg,
          sets: z.number().int(),
        })
        .meta({ id: 'FitCalendarDay' }),
    ),
    /** As of `to`. */
    streak_weeks: z.number().int(),
  })
  .meta({ id: 'FitCalendar' });

export const summaryQuery = z.object({
  today: queryDate,
  weeks: z.coerce.number().int().min(1).max(52).default(4),
  ...weekStart,
});

const nutritionAverages = z
  .object({
    days: z.number().int(),
    avg_kcal: z.number().nullable(),
    avg_protein_g: z.number().nullable(),
    avg_protein_g_per_kg: z.number().nullable(),
  })
  .meta({ id: 'FitNutritionAverages' });

export const summaryResponse = z
  .object({
    from: localDate,
    to: localDate,
    weeks: z.number().int(),
    totals: fitTotals,
    streak_weeks: z.number().int(),
    muscles: z.array(muscleShare),
    top_lifts: z.array(mainExercise),
    by_week: z.array(fitTotals.extend({ start: localDate, body_weight_kg: kg.nullable() })),
    /** Fully logged diary days only. */
    nutrition: z.object({ training_days: nutritionAverages, rest_days: nutritionAverages }),
    prs: z.array(listedPr),
  })
  .meta({ id: 'FitSummary' });
