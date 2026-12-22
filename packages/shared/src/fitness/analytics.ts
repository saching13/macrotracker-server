import {
  addDays,
  bucketEnd,
  bucketStart,
  bucketStarts,
  daysBetween,
  longestWeekStreak,
  nextBucketStart,
  weekStartOf,
  weekStreak,
  type StatBucket,
} from './dates.js';
import { MUSCLE_GROUPS, type MuscleGroup, type WeekStart } from './enums.js';
import {
  emptyTotals,
  exerciseTitle,
  isWorkingSet,
  personalRecords,
  sessionsOf,
  setVolume,
  totalsOf,
  workoutDuration,
  type BodyWeight,
  type ExerciseInfo,
  type LoggedWorkout,
  type StatsContext,
  type Totals,
  type WorkoutPr,
} from './stats.js';

/**
 * The statistics screens, reports and summaries, built from logged workouts
 * (see `stats.ts` for volume, e1RM and record definitions). Pure: dates
 * (`today`, ranges) and instants (`now`) are passed in, never read from a
 * clock. Every day, week, month and year is the workout's `local_date`.
 *
 * Muscles: a working set counts 1 set for the exercise's primary muscle and
 * 0.5 for each secondary muscle ("effective sets"); its volume is shared the
 * same way.
 */

export interface DateRange {
  /** Inclusive local dates. */
  from: string;
  to: string;
}

const inRange = (d: string, r: DateRange) => d >= r.from && d <= r.to;
const within = (ws: readonly LoggedWorkout[], r: DateRange) => ws.filter((w) => inRange(w.local_date, r));

/** The share of a working set each muscle gets: primary 1, secondaries 0.5. */
export function muscleShares(info: ExerciseInfo): [MuscleGroup, number][] {
  const out: [MuscleGroup, number][] = [[info.primary_muscle, 1]];
  for (const m of new Set(info.secondary_muscles)) if (m !== info.primary_muscle) out.push([m, 0.5]);
  return out;
}

/** Effective sets and volume per muscle in one workout. */
function workoutMuscles(
  w: LoggedWorkout,
  ctx: StatsContext,
): Map<MuscleGroup, { sets: number; volume_kg: number }> {
  const out = new Map<MuscleGroup, { sets: number; volume_kg: number }>();
  const bw = ctx.bodyWeightOn(w.local_date);
  for (const e of w.exercises) {
    const info = ctx.info(e.exercise_id);
    const shares = muscleShares(info);
    for (const set of e.sets) {
      if (!isWorkingSet(set)) continue;
      const v = setVolume(info.type, set, bw);
      for (const [m, share] of shares) {
        const acc = out.get(m) ?? { sets: 0, volume_kg: 0 };
        acc.sets += share;
        acc.volume_kg += v * share;
        out.set(m, acc);
      }
    }
  }
  return out;
}

const byMuscleOrder = (a: MuscleGroup, b: MuscleGroup) => MUSCLE_GROUPS.indexOf(a) - MUSCLE_GROUPS.indexOf(b);

// ── Overview (the profile header and the last 7 days) ──

export interface MuscleSets {
  muscle: MuscleGroup;
  sets: number;
}

export interface Overview {
  today: string;
  week_start: string;
  total_workouts: number;
  /** From the start of the current week to today. */
  this_week: Totals;
  last_7_days: {
    /** Seven days ending today, oldest first. */
    days: { date: string; workouts: number; is_today: boolean }[];
    totals: Totals;
    /** Effective sets per trained muscle, most first (the body graph). */
    muscles: MuscleSets[];
  };
  streak_weeks: number;
  lifetime: Totals;
}

function musclesOf(ws: readonly LoggedWorkout[], ctx: StatsContext): MuscleSets[] {
  const sets = new Map<MuscleGroup, number>();
  for (const w of ws) for (const [m, v] of workoutMuscles(w, ctx)) sets.set(m, (sets.get(m) ?? 0) + v.sets);
  return [...sets]
    .map(([muscle, n]) => ({ muscle, sets: n }))
    .sort((a, b) => b.sets - a.sets || byMuscleOrder(a.muscle, b.muscle));
}

export function statsOverview(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  today: string,
): Overview {
  // Workouts dated after today (a clock ahead, a planned entry) count nowhere.
  workouts = workouts.filter((w) => w.local_date <= today);
  const weekStart = weekStartOf(today, ctx.weekStart);
  const last7 = { from: addDays(today, -6), to: today };
  const recent = within(workouts, last7);
  const perDay = new Map<string, number>();
  for (const w of recent) perDay.set(w.local_date, (perDay.get(w.local_date) ?? 0) + 1);
  return {
    today,
    week_start: weekStart,
    total_workouts: workouts.length,
    this_week: totalsOf(within(workouts, { from: weekStart, to: today }), ctx),
    last_7_days: {
      days: Array.from({ length: 7 }, (_, i) => {
        const date = addDays(last7.from, i);
        return { date, workouts: perDay.get(date) ?? 0, is_today: date === today };
      }),
      totals: totalsOf(recent, ctx),
      muscles: musclesOf(recent, ctx),
    },
    streak_weeks: weekStreak(
      workouts.map((w) => w.local_date),
      today,
      ctx.weekStart,
    ),
    lifetime: totalsOf(workouts, ctx),
  };
}

// ── Trends ──

export const TREND_METRICS = ['workouts', 'duration', 'volume', 'sets', 'reps'] as const;
export type TrendMetric = (typeof TREND_METRICS)[number];

export interface BucketPoint {
  /** The bucket's first day. */
  start: string;
  value: number;
}

const metricOf = (t: Totals, m: TrendMetric) =>
  m === 'workouts'
    ? t.workouts
    : m === 'duration'
      ? t.duration_s
      : m === 'volume'
        ? t.volume_kg
        : m === 'sets'
          ? t.sets
          : t.reps;

/**
 * The range to report on: as given, with a side left out taken from the
 * data's first or last workout day. With no workouts, a side left out is the
 * given one (so its buckets still come back, zero-filled); null when neither
 * side is given and there are no workouts.
 */
export function dataRange(workouts: readonly LoggedWorkout[], r: Partial<DateRange>): DateRange | null {
  if (r.from && r.to) return { from: r.from, to: r.to };
  if (workouts.length === 0) {
    const d = r.from ?? r.to;
    return d ? { from: d, to: d } : null;
  }
  let lo = workouts[0]!.local_date;
  let hi = lo;
  for (const w of workouts) {
    if (w.local_date < lo) lo = w.local_date;
    if (w.local_date > hi) hi = w.local_date;
  }
  return { from: r.from ?? lo, to: r.to ?? hi };
}

/** One value per bucket (empty buckets are 0), oldest first. */
export function statsTrend(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  metric: TrendMetric,
  bucket: StatBucket,
  range: DateRange,
): BucketPoint[] {
  const byBucket = new Map<string, Totals>();
  for (const w of within(workouts, range)) {
    const b = bucketStart(w.local_date, bucket, ctx.weekStart);
    byBucket.set(b, byBucket.get(b) ?? emptyTotals());
    const t = totalsOf([w], ctx);
    const acc = byBucket.get(b)!;
    acc.workouts += t.workouts;
    acc.duration_s += t.duration_s;
    acc.volume_kg += t.volume_kg;
    acc.sets += t.sets;
    acc.reps += t.reps;
  }
  return bucketStarts(range.from, range.to, bucket, ctx.weekStart).map((start) => ({
    start,
    value: metricOf(byBucket.get(start) ?? emptyTotals(), metric),
  }));
}

export interface MuscleSeries {
  muscle: MuscleGroup;
  points: BucketPoint[];
}

/** Effective sets per muscle per bucket. With no `muscles`, every muscle trained in the range. */
export function muscleSetSeries(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  bucket: StatBucket,
  range: DateRange,
  muscles?: readonly MuscleGroup[],
): MuscleSeries[] {
  const counts = new Map<MuscleGroup, Map<string, number>>();
  for (const w of within(workouts, range)) {
    const b = bucketStart(w.local_date, bucket, ctx.weekStart);
    for (const [m, v] of workoutMuscles(w, ctx)) {
      const row = counts.get(m) ?? new Map<string, number>();
      row.set(b, (row.get(b) ?? 0) + v.sets);
      counts.set(m, row);
    }
  }
  const starts = bucketStarts(range.from, range.to, bucket, ctx.weekStart);
  const which = muscles?.length ? [...new Set(muscles)] : [...counts.keys()];
  return which.sort(byMuscleOrder).map((muscle) => ({
    muscle,
    points: starts.map((start) => ({ start, value: counts.get(muscle)?.get(start) ?? 0 })),
  }));
}

// ── Muscle distribution ──

export interface MuscleShare {
  muscle: MuscleGroup;
  sets: number;
  volume_kg: number;
  /** Workouts that trained the muscle at all. */
  workouts: number;
  /** Days with a working set for the muscle. */
  days: number;
  /** Each workout's duration, split by its muscles' share of its effective sets. */
  duration_s: number;
  /** Each value as a share (0–1) of its sum over all muscles. */
  share: { sets: number; volume: number; workouts: number; duration: number };
}

export interface Distribution extends DateRange {
  muscles: MuscleShare[];
}

export function muscleDistribution(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  range: DateRange,
): Distribution {
  const acc = new Map<MuscleGroup, Omit<MuscleShare, 'share' | 'muscle' | 'days'>>();
  const trained = new Map<MuscleGroup, Set<string>>();
  for (const w of within(workouts, range)) {
    const ms = workoutMuscles(w, ctx);
    const total = [...ms.values()].reduce((n, v) => n + v.sets, 0);
    const duration = workoutDuration(w) ?? 0;
    for (const [m, v] of ms) {
      const a = acc.get(m) ?? { sets: 0, volume_kg: 0, workouts: 0, duration_s: 0 };
      a.sets += v.sets;
      a.volume_kg += v.volume_kg;
      a.workouts += 1;
      a.duration_s += total > 0 ? (duration * v.sets) / total : 0;
      acc.set(m, a);
      const dates = trained.get(m) ?? new Set();
      if (v.sets > 0) dates.add(w.local_date);
      trained.set(m, dates);
    }
  }
  const sum = { sets: 0, volume: 0, workouts: 0, duration: 0 };
  for (const a of acc.values()) {
    sum.sets += a.sets;
    sum.volume += a.volume_kg;
    sum.workouts += a.workouts;
    sum.duration += a.duration_s;
  }
  const part = (v: number, total: number) => (total > 0 ? v / total : 0);
  return {
    ...range,
    muscles: [...acc]
      .map(([muscle, a]) => ({
        muscle,
        ...a,
        days: trained.get(muscle)!.size,
        share: {
          sets: part(a.sets, sum.sets),
          volume: part(a.volume_kg, sum.volume),
          workouts: part(a.workouts, sum.workouts),
          duration: part(a.duration_s, sum.duration),
        },
      }))
      .sort((a, b) => b.sets - a.sets || byMuscleOrder(a.muscle, b.muscle)),
  };
}

/** The same number of days just before `range`. */
export function previousRange(range: DateRange): DateRange {
  const days = daysBetween(range.from, range.to) + 1;
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) };
}

// ── Main exercises ──

export interface MainExercise {
  exercise_id: string;
  title: string;
  sessions: number;
  sets: number;
  volume_kg: number;
  /** The best e1RM in the range; null for exercises without one. */
  best_e1rm_kg: number | null;
  last_date: string;
}

/** The most-logged exercises in the range: most sessions first, then most sets. */
export function mainExercises(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  range: DateRange,
  limit = 10,
): MainExercise[] {
  const acc = new Map<string, MainExercise>();
  for (const w of within(workouts, range)) {
    for (const s of sessionsOf(w, ctx)) {
      const a = acc.get(s.exercise_id) ?? {
        exercise_id: s.exercise_id,
        title: exerciseTitle(ctx, s.exercise_id, w),
        sessions: 0,
        sets: 0,
        volume_kg: 0,
        best_e1rm_kg: null,
        last_date: w.local_date,
      };
      a.sessions++;
      a.sets += s.set_count;
      a.volume_kg += s.volume_kg;
      const e = s.bests.e1rm?.value;
      if (e !== undefined && (a.best_e1rm_kg === null || e > a.best_e1rm_kg)) a.best_e1rm_kg = e;
      if (w.local_date > a.last_date) a.last_date = w.local_date;
      acc.set(s.exercise_id, a);
    }
  }
  return [...acc.values()]
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        b.sets - a.sets ||
        a.title.localeCompare(b.title) ||
        (a.exercise_id < b.exercise_id ? -1 : 1),
    )
    .slice(0, limit);
}

// ── Calendar ──

export interface CalendarDay {
  date: string;
  workouts: number;
  workout_ids: string[];
  duration_s: number;
  volume_kg: number;
  sets: number;
}

/** The days in the range with a workout, oldest first (the training heatmap). */
export function trainingCalendar(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  range: DateRange,
): CalendarDay[] {
  const days = new Map<string, CalendarDay>();
  for (const w of within(workouts, range)) {
    const d = days.get(w.local_date) ?? {
      date: w.local_date,
      workouts: 0,
      workout_ids: [],
      duration_s: 0,
      volume_kg: 0,
      sets: 0,
    };
    const t = totalsOf([w], ctx);
    d.workouts++;
    d.workout_ids.push(w.id);
    d.duration_s += t.duration_s;
    d.volume_kg += t.volume_kg;
    d.sets += t.sets;
    days.set(w.local_date, d);
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ── PRs, listed ──

export interface ListedPr extends WorkoutPr {
  workout_id: string;
  local_date: string;
  title: string;
}

/** The PRs set by workouts in the range, oldest first. Pass every workout: PRs are judged against all earlier ones. */
export function prsIn(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  range: DateRange,
  prs: Map<string, WorkoutPr[]> = personalRecords(workouts, ctx),
): ListedPr[] {
  return within(workouts, range)
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at) || (a.id < b.id ? -1 : 1))
    .flatMap((w) =>
      (prs.get(w.id) ?? []).map((p) => ({
        ...p,
        workout_id: w.id,
        local_date: w.local_date,
        title: exerciseTitle(ctx, p.exercise_id, w),
      })),
    );
}

// ── Reports ──

export const REPORT_PERIODS = ['month', 'year'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export interface Report extends DateRange {
  period: ReportPeriod;
  totals: Totals;
  previous: DateRange & { totals: Totals };
  /** Muscle distribution against the previous period. */
  muscles: { current: MuscleShare[]; previous: MuscleShare[] };
  prs: ListedPr[];
  /** Days with a workout, oldest first. */
  workout_days: string[];
  top_exercises: MainExercise[];
  /** Year reports: every month of the year. Empty for month reports. */
  months: (Totals & { start: string })[];
  /** Year reports: the month with the most workouts (the earliest on a tie); null otherwise or with none. */
  busiest_month: string | null;
  /** The longest run of consecutive weeks with a workout inside the period. */
  longest_streak_weeks: number;
}

/** The month or year holding `date`, and the one before it. */
export function reportRange(period: ReportPeriod, date: string): { current: DateRange; previous: DateRange } {
  const start = period === 'month' ? `${date.slice(0, 7)}-01` : `${date.slice(0, 4)}-01-01`;
  const end = bucketEnd(start, period);
  const prevEnd = addDays(start, -1);
  const prevStart = bucketStart(prevEnd, period, 'mon');
  return { current: { from: start, to: end }, previous: { from: prevStart, to: prevEnd } };
}

/** The monthly report or the year in review. Pass every workout (PRs look back before the period). */
export function trainingReport(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  period: ReportPeriod,
  date: string,
  prs?: Map<string, WorkoutPr[]>,
): Report {
  const { current, previous } = reportRange(period, date);
  const mine = within(workouts, current);
  const months: (Totals & { start: string })[] = [];
  if (period === 'year') {
    for (let m = current.from; m <= current.to; m = nextBucketStart(m, 'month')) {
      months.push({ start: m, ...totalsOf(within(mine, { from: m, to: bucketEnd(m, 'month') }), ctx) });
    }
  }
  let busiest: string | null = null;
  let most = 0;
  for (const m of months) {
    if (m.workouts > most) {
      most = m.workouts;
      busiest = m.start;
    }
  }
  return {
    period,
    ...current,
    totals: totalsOf(mine, ctx),
    previous: { ...previous, totals: totalsOf(within(workouts, previous), ctx) },
    muscles: {
      current: muscleDistribution(mine, ctx, current).muscles,
      previous: muscleDistribution(workouts, ctx, previous).muscles,
    },
    prs: prsIn(workouts, ctx, current, prs),
    workout_days: [...new Set(mine.map((w) => w.local_date))].sort(),
    top_exercises: mainExercises(mine, ctx, current, 5),
    months,
    busiest_month: busiest,
    longest_streak_weeks: longestWeekStreak(
      mine.map((w) => w.local_date),
      ctx.weekStart,
    ),
  };
}

// ── Recovery ──

/**
 * Recovery-mode constants. A planning hint, not physiology: each muscle's
 * load is its effective sets, each workout's decaying with a half-life that
 * grows with how many sets it gave the muscle, and tapering to nothing over
 * the window. The score is 100 minus the load as a share of FULL_LOAD_SETS.
 */
export const RECOVERY = {
  /** Half-life of a light session's load (up to HEAVY_FROM_SETS sets). */
  half_life_h: 48,
  heavy_from_sets: 3,
  /** Each set beyond HEAVY_FROM_SETS lengthens the half-life by this share. */
  half_life_per_set: 0.1,
  max_half_life_h: 96,
  /** Load older than this is gone (so a week off scores 100). */
  window_h: 168,
  /** This much load right now scores 0. */
  full_load_sets: 10,
} as const;

export interface MuscleRecovery {
  muscle: MuscleGroup;
  /** When the last workout (before `now`) that trained it ended; null if none in the data given. */
  last_trained_at: string | null;
  hours_since: number | null;
  /** Effective sets in the window, undecayed. */
  recent_sets: number;
  /** The decayed load, in effective sets. */
  load: number;
  /** 0 (just hammered) to 100 (fresh). */
  score: number;
}

const HOUR_MS = 3_600_000;

/** The instant a workout's load starts to clear: its end, or its start while live. */
const doneAt = (w: LoggedWorkout) => Date.parse(w.ended_at ?? w.started_at);

/** Recovery for every muscle group, as of `now` (an instant); workouts after `now` are ignored. */
export function muscleRecovery(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  now: string,
): MuscleRecovery[] {
  const t = Date.parse(now);
  const R = RECOVERY;
  const acc = new Map<MuscleGroup, { last: number; lastIso: string; recent: number; load: number }>();
  for (const w of workouts) {
    const at = doneAt(w);
    if (!(at <= t)) continue;
    const hours = (t - at) / HOUR_MS;
    for (const [m, v] of workoutMuscles(w, ctx)) {
      if (v.sets <= 0) continue;
      const a = acc.get(m) ?? { last: -Infinity, lastIso: '', recent: 0, load: 0 };
      if (at > a.last) {
        a.last = at;
        a.lastIso = new Date(at).toISOString();
      }
      if (hours < R.window_h) {
        const halfLife = Math.min(
          R.max_half_life_h,
          R.half_life_h * (1 + R.half_life_per_set * Math.max(0, v.sets - R.heavy_from_sets)),
        );
        a.recent += v.sets;
        a.load += v.sets * 0.5 ** (hours / halfLife) * (1 - hours / R.window_h);
      }
      acc.set(m, a);
    }
  }
  return MUSCLE_GROUPS.map((muscle) => {
    const a = acc.get(muscle);
    const load = a?.load ?? 0;
    return {
      muscle,
      last_trained_at: a ? a.lastIso : null,
      hours_since: a ? (t - a.last) / HOUR_MS : null,
      recent_sets: a?.recent ?? 0,
      load,
      score: Math.round(Math.min(100, Math.max(0, 100 * (1 - load / R.full_load_sets)))),
    };
  });
}

// ── Training and nutrition ──

/** A diary day's totals (from the macro DataService). */
export interface NutritionDay {
  date: string;
  kcal: number;
  protein_g: number;
  /** Days the user marked as not fully logged are left out. */
  partial: boolean;
}

export interface NutritionAverages {
  /** Fully logged days. */
  days: number;
  avg_kcal: number | null;
  avg_protein_g: number | null;
  /** Protein per kg of body weight, averaged over the days with a weigh-in on record. */
  avg_protein_g_per_kg: number | null;
}

export interface TrainingNutrition {
  training_days: NutritionAverages;
  rest_days: NutritionAverages;
}

/** Average calories and protein on training vs rest days, over fully logged diary days. */
export function trainingNutrition(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  days: readonly NutritionDay[],
): TrainingNutrition {
  const trained = new Set(workouts.map((w) => w.local_date));
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const of = (list: readonly NutritionDay[]): NutritionAverages => {
    const perKg = list.flatMap((d) => {
      const bw = ctx.bodyWeightOn(d.date);
      return bw ? [d.protein_g / bw] : [];
    });
    return {
      days: list.length,
      avg_kcal: avg(list.map((d) => d.kcal)),
      avg_protein_g: avg(list.map((d) => d.protein_g)),
      avg_protein_g_per_kg: avg(perKg),
    };
  };
  const full = days.filter((d) => !d.partial);
  return {
    training_days: of(full.filter((d) => trained.has(d.date))),
    rest_days: of(full.filter((d) => !trained.has(d.date))),
  };
}

// ── Summary ──

export interface SummaryWeek extends Totals {
  start: string;
  /** The average weigh-in that week; null without one. */
  body_weight_kg: number | null;
}

export interface Summary extends DateRange {
  weeks: number;
  totals: Totals;
  streak_weeks: number;
  muscles: MuscleShare[];
  top_lifts: MainExercise[];
  /** One row per week, oldest first: training volume against body weight. */
  by_week: SummaryWeek[];
  nutrition: TrainingNutrition;
  prs: ListedPr[];
}

/** The summary's days: from the start of the week `weeks - 1` weeks back, to `today`. */
export const summaryRange = (today: string, weeks: number, weekStart: WeekStart): DateRange => ({
  from: addDays(weekStartOf(today, weekStart), -7 * (weeks - 1)),
  to: today,
});

/**
 * The last `weeks` weeks up to `today` (the current week counts as one):
 * sessions, volume per muscle, streak, top lifts, PRs, and the diary joined
 * in. `days` are the diary totals of the range; `weighIns` the raw weigh-ins.
 */
export function trainingSummary(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  today: string,
  weeks: number,
  days: readonly NutritionDay[],
  weighIns: readonly BodyWeight[],
  prs?: Map<string, WorkoutPr[]>,
): Summary {
  const range = summaryRange(today, weeks, ctx.weekStart);
  const mine = within(workouts, range);
  const weekly = new Map<string, number[]>();
  for (const w of weighIns) {
    if (!inRange(w.date, range)) continue;
    const b = weekStartOf(w.date, ctx.weekStart);
    weekly.set(b, [...(weekly.get(b) ?? []), w.weight_kg]);
  }
  return {
    ...range,
    weeks,
    totals: totalsOf(mine, ctx),
    streak_weeks: weekStreak(
      workouts.map((w) => w.local_date),
      today,
      ctx.weekStart,
    ),
    muscles: muscleDistribution(mine, ctx, range).muscles,
    top_lifts: mainExercises(mine, ctx, range, 5),
    by_week: bucketStarts(range.from, range.to, 'week', ctx.weekStart).map((start) => {
      const ws = weekly.get(start);
      return {
        start,
        ...totalsOf(within(mine, { from: start, to: addDays(start, 6) }), ctx),
        body_weight_kg: ws ? ws.reduce((a, b) => a + b, 0) / ws.length : null,
      };
    }),
    nutrition: trainingNutrition(
      mine,
      ctx,
      days.filter((d) => inRange(d.date, range)),
    ),
    prs: prsIn(workouts, ctx, range, prs),
  };
}
