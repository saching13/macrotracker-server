import type { ExerciseType, MuscleGroup, SetType, WeekStart } from './enums.js';

/**
 * Training statistics derived from logged sets. Pure: no I/O and no clock, so
 * the server, the web app and the mobile app (offline) get the same answers.
 * Records are never stored; they're always derived from the sets.
 */

/** A logged set, as far as the statistics care. */
export interface StatSet {
  type: SetType;
  position: number;
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
}

export interface StatExercise<S extends StatSet = StatSet> {
  exercise_id: string;
  position: number;
  sets: S[];
}

export interface StatWorkout<S extends StatSet = StatSet> {
  id: string;
  /** UTC instant (ISO-8601 with an offset). */
  started_at: string;
  /** Null while the session is live: live sessions are never "previous". */
  ended_at: string | null;
  exercises: StatExercise<S>[];
}

/** What the "Previous" column shows for a set: the same set from last time. */
export interface PreviousSet {
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
}

const byPosition = <T extends { position: number }>(xs: readonly T[]) =>
  [...xs].sort((a, b) => a.position - b.position);

/** Orders workouts by start instant, then id, so equal starts still have one order. */
function earlier(a: Pick<StatWorkout, 'id' | 'started_at'>, b: Pick<StatWorkout, 'id' | 'started_at'>) {
  const ta = Date.parse(a.started_at);
  const tb = Date.parse(b.started_at);
  return ta !== tb ? ta < tb : a.id < b.id;
}

/** Every set of `exerciseId` in a workout, in exercise then set order (an exercise can appear twice). */
function setsOf<S extends StatSet>(w: StatWorkout<S>, exerciseId: string): S[] {
  return byPosition(w.exercises)
    .filter((e) => e.exercise_id === exerciseId)
    .flatMap((e) => byPosition(e.sets));
}

/**
 * The last completed workout before `current` that contains `exerciseId`, or
 * null. "Before" is by start instant (ties broken by id); `current` itself
 * and live sessions never count.
 */
export function lastCompletedWith<W extends StatWorkout>(
  exerciseId: string,
  current: Pick<StatWorkout, 'id' | 'started_at'>,
  history: readonly W[],
): W | null {
  let best: W | null = null;
  for (const w of history) {
    if (w.id === current.id || w.ended_at === null || !earlier(w, current)) continue;
    if (!w.exercises.some((e) => e.exercise_id === exerciseId)) continue;
    if (best === null || earlier(best, w)) best = w;
  }
  return best;
}

/**
 * The "Previous" value of every set in `current`: for each exercise, the
 * same set from the last completed workout containing that exercise.
 * Positions count per set type, so the second warm-up lines up with the
 * second warm-up and the first working set with the first working set.
 *
 * An exercise done twice in one workout is counted as one run of sets, on
 * both sides, so its second block continues where the first left off.
 *
 * The result runs parallel to `current.exercises` and their `sets`, both in
 * position order; null where there's nothing to show ("–").
 */
export function previousSets(
  current: StatWorkout,
  history: readonly StatWorkout[],
): (PreviousSet | null)[][] {
  const counts = new Map<string, Map<SetType, number>>();
  return byPosition(current.exercises).map((ex) => {
    const last = lastCompletedWith(ex.exercise_id, current, history);
    const before = last ? setsOf(last, ex.exercise_id) : [];
    const seen = counts.get(ex.exercise_id) ?? new Map<SetType, number>();
    counts.set(ex.exercise_id, seen);
    return byPosition(ex.sets).map((set) => {
      const nth = seen.get(set.type) ?? 0;
      seen.set(set.type, nth + 1);
      const prev = before.filter((p) => p.type === set.type)[nth];
      return prev
        ? {
            weight_kg: prev.weight_kg,
            reps: prev.reps,
            duration_s: prev.duration_s,
            distance_m: prev.distance_m,
          }
        : null;
    });
  });
}

// ── Volume, e1RM and records ──
//
// Definitions (the plan's "Statistics"):
// - Working sets are every set type but `warmup`. Warm-ups never count toward
//   volume, set and rep totals or records.
// - A set's load is the weight as entered (a total: no per-hand doubling).
//   Bodyweight exercises add the logged body weight for the workout's date
//   (`weight_kg` is then the added weight); assisted ones count body weight
//   minus the assistance, never below 0. With no weigh-in on record, body
//   weight counts as 0.
// - Volume is load × reps, summed over working sets; sets without reps
//   (holds, carries, cardio) add none.
// - e1RM is Epley's estimate, weight × (1 + reps / 30), for sets of 1 to 12
//   reps (a single counts as itself), on weight-and-reps exercises only.
// - A personal record (PR) is a session that beats every earlier session of
//   the same exercise in one of RECORD_KINDS, by start instant. The first
//   session of an exercise sets the baseline and is not a PR.

/** A logged set with its id, so records can point at it. */
export interface LoggedSet extends StatSet {
  id: string;
  /** Effort, shown in history; the statistics don't use it. */
  rpe?: number | null;
  rir?: number | null;
  /** The target it was planned with (the progression engine reads these; the statistics don't). */
  target_weight_kg?: number | null;
  target_reps?: number | null;
}

export interface LoggedExercise extends StatExercise<LoggedSet> {
  /** The title snapshotted when it was logged. */
  title: string;
}

export interface LoggedWorkout extends StatWorkout<LoggedSet> {
  title: string;
  /** The user's local day when it started; every bucket uses it. */
  local_date: string;
  exercises: LoggedExercise[];
}

/** What the statistics need to know about an exercise. */
export interface ExerciseInfo {
  title: string;
  type: ExerciseType;
  primary_muscle: MuscleGroup;
  secondary_muscles: readonly MuscleGroup[];
}

/** One weigh-in (from the macro `weights` table). */
export interface BodyWeight {
  date: string;
  weight_kg: number;
}

export interface StatsInput {
  /** The library, by exercise id. Unknown ids count as weight-and-reps for muscle `other`, titled by their snapshot. */
  exercises: Readonly<Record<string, ExerciseInfo>> | ReadonlyMap<string, ExerciseInfo>;
  /** Weigh-ins, any order; several on one date use the last one given. */
  body_weights?: readonly BodyWeight[];
  week_start?: WeekStart;
}

/** Lookups the statistics share; make one with `statsContext`. */
export interface StatsContext {
  info(exerciseId: string): ExerciseInfo;
  /** The body weight for a date: the last weigh-in on or before it, else the first one after; null with none. */
  bodyWeightOn(date: string): number | null;
  weekStart: WeekStart;
}

/** An exercise no longer in the library (its title comes from the workout's snapshot). */
const UNKNOWN_EXERCISE: ExerciseInfo = {
  title: '',
  type: 'weight_reps',
  primary_muscle: 'other',
  secondary_muscles: [],
};

export function statsContext(input: StatsInput): StatsContext {
  const ex = input.exercises;
  const get =
    ex instanceof Map
      ? (id: string) => (ex as ReadonlyMap<string, ExerciseInfo>).get(id)
      : (id: string) =>
          Object.hasOwn(ex, id) ? (ex as Readonly<Record<string, ExerciseInfo>>)[id] : undefined;
  // Sorted by date; a stable sort keeps the given order within a date, and the last one wins.
  const weights = [...(input.body_weights ?? [])]
    .map((w, i) => ({ ...w, i }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i));
  return {
    info: (id) => get(id) ?? UNKNOWN_EXERCISE,
    weekStart: input.week_start ?? 'mon',
    bodyWeightOn(date) {
      if (weights.length === 0) return null;
      // The last index with weights[i].date <= date.
      let lo = 0;
      let hi = weights.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (weights[mid]!.date <= date) {
          found = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      return (found >= 0 ? weights[found]! : weights[0]!).weight_kg;
    },
  };
}

/** The library's title, else the one snapshotted in the workout (an exercise no longer in the library). */
export function exerciseTitle(ctx: StatsContext, exerciseId: string, w?: LoggedWorkout): string {
  return ctx.info(exerciseId).title || (w?.exercises.find((e) => e.exercise_id === exerciseId)?.title ?? '');
}

export const isWorkingSet = (s: Pick<StatSet, 'type'>): boolean => s.type !== 'warmup';

/** Exercise types whose `weight_kg` is a load lifted (records track the heaviest). */
export const WEIGHTED_TYPES: ReadonlySet<ExerciseType> = new Set([
  'weight_reps',
  'bodyweight_reps',
  'weight_duration',
  'short_distance_weight',
]);

/** The most reps an e1RM is estimated from. */
export const E1RM_MAX_REPS = 12;

/** Epley's one-rep max estimate; null outside 1–12 reps or without a weight. */
export function epley(weightKg: number | null, reps: number | null): number | null {
  if (weightKg === null || reps === null || weightKg <= 0 || reps < 1 || reps > E1RM_MAX_REPS) return null;
  return reps === 1 ? weightKg : weightKg * (1 + reps / 30);
}

/** The load a set moves, in kg: the weight entered, or body weight ± it for bodyweight exercises. */
export function setLoad(type: ExerciseType, set: StatSet, bodyWeightKg: number | null): number {
  const w = set.weight_kg ?? 0;
  if (type === 'bodyweight_reps') return (bodyWeightKg ?? 0) + w;
  if (type === 'bodyweight_assisted_reps') return Math.max(0, (bodyWeightKg ?? 0) - w);
  return w;
}

/** A set's volume (load × reps); 0 for warm-ups and sets without reps. */
export function setVolume(type: ExerciseType, set: StatSet, bodyWeightKg: number | null): number {
  if (!isWorkingSet(set) || set.reps === null) return 0;
  return setLoad(type, set, bodyWeightKg) * set.reps;
}

export const RECORD_KINDS = [
  'heaviest',
  'e1rm',
  'best_set_volume',
  'session_volume',
  'most_reps',
  'best_time',
  'longest_distance',
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
type SetRecordKind = Exclude<RecordKind, 'session_volume'>;
const SET_KINDS = RECORD_KINDS.filter((k): k is SetRecordKind => k !== 'session_volume');

/** A set's value in each per-set record kind (null where it doesn't apply). */
function setValues(
  type: ExerciseType,
  set: StatSet,
  bodyWeightKg: number | null,
): Record<SetRecordKind, number | null> {
  const positive = (v: number | null) => (v !== null && v > 0 ? v : null);
  return {
    heaviest: WEIGHTED_TYPES.has(type) ? positive(set.weight_kg) : null,
    e1rm: type === 'weight_reps' ? epley(set.weight_kg, set.reps) : null,
    best_set_volume: positive(setVolume(type, set, bodyWeightKg)),
    most_reps: positive(set.reps),
    best_time: positive(set.duration_s),
    longest_distance: positive(set.distance_m),
  };
}

/** Floating-point noise below this never makes a record. */
const EPS = 1e-9;

/** The best of one exercise in one workout, per record kind; `set` is null for session volume. */
export interface SessionBest {
  value: number;
  set: LoggedSet | null;
}

/** One exercise's sets in one workout (an exercise listed twice counts once). */
export interface ExerciseSession {
  workout: LoggedWorkout;
  exercise_id: string;
  /** Every set, warm-ups included, in exercise then set order. */
  sets: LoggedSet[];
  body_weight_kg: number | null;
  volume_kg: number;
  /** Working sets. */
  set_count: number;
  reps: number;
  bests: Partial<Record<RecordKind, SessionBest>>;
}

const instantOf = (w: Pick<StatWorkout, 'started_at'>) => Date.parse(w.started_at);

/** Orders workouts by start instant, then id: the order records are set in. */
export function chronological<W extends Pick<StatWorkout, 'id' | 'started_at'>>(workouts: readonly W[]): W[] {
  return workouts
    .map((w) => ({ w, t: instantOf(w) }))
    .sort((a, b) => a.t - b.t || (a.w.id < b.w.id ? -1 : a.w.id > b.w.id ? 1 : 0))
    .map((x) => x.w);
}

/** The sessions of every exercise in a workout, in the order they first appear. */
export function sessionsOf(w: LoggedWorkout, ctx: StatsContext): ExerciseSession[] {
  const out = new Map<string, ExerciseSession>();
  const bw = ctx.bodyWeightOn(w.local_date);
  for (const e of byPosition(w.exercises)) {
    let s = out.get(e.exercise_id);
    if (!s) {
      s = {
        workout: w,
        exercise_id: e.exercise_id,
        sets: [],
        body_weight_kg: bw,
        volume_kg: 0,
        set_count: 0,
        reps: 0,
        bests: {},
      };
      out.set(e.exercise_id, s);
    }
    const type = ctx.info(e.exercise_id).type;
    for (const set of byPosition(e.sets)) {
      s.sets.push(set);
      if (!isWorkingSet(set)) continue;
      s.set_count++;
      s.reps += set.reps ?? 0;
      s.volume_kg += setVolume(type, set, bw);
      const values = setValues(type, set, bw);
      for (const kind of SET_KINDS) {
        const v = values[kind];
        const best = s.bests[kind];
        if (v !== null && (!best || v > best.value + EPS)) s.bests[kind] = { value: v, set };
      }
    }
  }
  for (const s of out.values())
    if (s.volume_kg > 0) s.bests.session_volume = { value: s.volume_kg, set: null };
  return [...out.values()];
}

/** A record a workout set: it beat `previous`, the best before it. */
export interface WorkoutPr {
  exercise_id: string;
  kind: RecordKind;
  value: number;
  previous: number;
  /** The set that did it; null for session volume. */
  set_id: string | null;
}

/** Each exercise's best value per record kind (missing kinds were never done). */
export type RecordBests = Map<string, Partial<Record<RecordKind, number>>>;

/**
 * The bests of every exercise over `workouts`: the most each record kind
 * reached in any session. Seeding `personalRecords` with the bests of every
 * workout before a window judges the window as if it had walked them all
 * (the server works these out with one aggregate query instead of loading
 * the history; it still derives them from the sets, never stores them).
 */
export function recordBests(workouts: readonly LoggedWorkout[], ctx: StatsContext): RecordBests {
  const out: RecordBests = new Map();
  for (const w of workouts) {
    for (const s of sessionsOf(w, ctx)) {
      const seen = out.get(s.exercise_id) ?? {};
      for (const kind of RECORD_KINDS) {
        const b = s.bests[kind];
        if (b && (seen[kind] === undefined || b.value > seen[kind])) seen[kind] = b.value;
      }
      out.set(s.exercise_id, seen);
    }
  }
  return out;
}

/**
 * Every workout's PRs, by workout id, walking the workouts in start order.
 * A PR is judged against everything earlier in the list, so pass every
 * earlier workout with the exercises you ask about, or pass `prior`: the
 * `recordBests` of everything before the earliest of them.
 */
export function personalRecords(
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  prior?: RecordBests,
): Map<string, WorkoutPr[]> {
  const best: RecordBests = new Map([...(prior ?? [])].map(([id, b]) => [id, { ...b }]));
  const out = new Map<string, WorkoutPr[]>();
  for (const w of chronological(workouts)) {
    const prs: WorkoutPr[] = [];
    for (const s of sessionsOf(w, ctx)) {
      const seen = best.get(s.exercise_id) ?? {};
      for (const kind of RECORD_KINDS) {
        const b = s.bests[kind];
        if (!b) continue;
        const prev = seen[kind];
        if (prev === undefined) {
          seen[kind] = b.value;
        } else if (b.value > prev + EPS) {
          prs.push({
            exercise_id: s.exercise_id,
            kind,
            value: b.value,
            previous: prev,
            set_id: b.set?.id ?? null,
          });
          seen[kind] = b.value;
        }
      }
      best.set(s.exercise_id, seen);
    }
    out.set(w.id, prs);
  }
  return out;
}

/** An all-time best, with the workout (and set) it came from. */
export interface RecordHolder {
  value: number;
  workout_id: string;
  local_date: string;
  /** Null for session volume. */
  set_id: string | null;
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
}

/** The heaviest weight lifted for exactly `reps` reps. */
export interface SetRecord {
  reps: number;
  weight_kg: number;
  workout_id: string;
  local_date: string;
  set_id: string;
}

export interface ExerciseRecords {
  exercise_id: string;
  sessions: number;
  records: Partial<Record<RecordKind, RecordHolder>>;
  /** The rep counts 1–20 done with a weight, fewest reps first. */
  set_records: SetRecord[];
}

export const SET_RECORD_MAX_REPS = 20;

const holder = (s: ExerciseSession, b: SessionBest): RecordHolder => ({
  value: b.value,
  workout_id: s.workout.id,
  local_date: s.workout.local_date,
  set_id: b.set?.id ?? null,
  weight_kg: b.set?.weight_kg ?? null,
  reps: b.set?.reps ?? null,
  duration_s: b.set?.duration_s ?? null,
  distance_m: b.set?.distance_m ?? null,
});

/** Every session of `exerciseId`, oldest first. */
export function exerciseSessions(
  exerciseId: string,
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
): ExerciseSession[] {
  const out: ExerciseSession[] = [];
  for (const w of chronological(workouts)) {
    if (!w.exercises.some((e) => e.exercise_id === exerciseId)) continue;
    out.push(sessionsOf(w, ctx).find((x) => x.exercise_id === exerciseId)!);
  }
  return out;
}

/** All-time records of one exercise; a tie stays with the earlier session. */
export function exerciseRecords(
  exerciseId: string,
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
): ExerciseRecords {
  const sessions = exerciseSessions(exerciseId, workouts, ctx);
  const records: Partial<Record<RecordKind, RecordHolder>> = {};
  const byReps = new Map<number, SetRecord>();
  const weighted = WEIGHTED_TYPES.has(ctx.info(exerciseId).type);
  for (const s of sessions) {
    for (const kind of RECORD_KINDS) {
      const b = s.bests[kind];
      const r = records[kind];
      if (b && (!r || b.value > r.value + EPS)) records[kind] = holder(s, b);
    }
    if (!weighted) continue;
    for (const set of s.sets) {
      if (!isWorkingSet(set) || set.reps === null || set.weight_kg === null || set.weight_kg <= 0) continue;
      if (set.reps < 1 || set.reps > SET_RECORD_MAX_REPS) continue;
      const r = byReps.get(set.reps);
      if (!r || set.weight_kg > r.weight_kg + EPS) {
        byReps.set(set.reps, {
          reps: set.reps,
          weight_kg: set.weight_kg,
          workout_id: s.workout.id,
          local_date: s.workout.local_date,
          set_id: set.id,
        });
      }
    }
  }
  return {
    exercise_id: exerciseId,
    sessions: sessions.length,
    records,
    set_records: [...byReps.values()].sort((a, b) => a.reps - b.reps),
  };
}

export const CHART_METRICS = [
  'heaviest',
  'e1rm',
  'best_set_volume',
  'session_volume',
  'total_reps',
  'most_reps',
  'best_time',
  'longest_distance',
] as const;
export type ChartMetric = (typeof CHART_METRICS)[number];

export interface ChartPoint {
  workout_id: string;
  local_date: string;
  value: number;
}

/** One point per session of the exercise that has the metric, oldest first, within `from`–`to` (inclusive). */
export function exerciseChart(
  exerciseId: string,
  metric: ChartMetric,
  workouts: readonly LoggedWorkout[],
  ctx: StatsContext,
  range: { from?: string; to?: string } = {},
): ChartPoint[] {
  const out: ChartPoint[] = [];
  for (const s of exerciseSessions(exerciseId, workouts, ctx)) {
    const d = s.workout.local_date;
    if ((range.from && d < range.from) || (range.to && d > range.to)) continue;
    const value = metric === 'total_reps' ? (s.reps > 0 ? s.reps : null) : (s.bests[metric]?.value ?? null);
    if (value !== null) out.push({ workout_id: s.workout.id, local_date: d, value });
  }
  return out;
}

/** Seconds from start to end; null while live. */
export const workoutDuration = (w: Pick<StatWorkout, 'started_at' | 'ended_at'>): number | null =>
  w.ended_at === null ? null : Math.max(0, (Date.parse(w.ended_at) - instantOf(w)) / 1000);

export interface Totals {
  workouts: number;
  /** Live sessions add nothing until they end. */
  duration_s: number;
  volume_kg: number;
  /** Working sets. */
  sets: number;
  reps: number;
}

export const emptyTotals = (): Totals => ({ workouts: 0, duration_s: 0, volume_kg: 0, sets: 0, reps: 0 });

/** Totals of one workout (`workouts` is 1). */
export function workoutTotals(w: LoggedWorkout, ctx: StatsContext): Totals {
  const t = emptyTotals();
  addWorkout(t, w, ctx);
  return t;
}

function addWorkout(t: Totals, w: LoggedWorkout, ctx: StatsContext) {
  t.workouts++;
  t.duration_s += workoutDuration(w) ?? 0;
  for (const s of sessionsOf(w, ctx)) {
    t.volume_kg += s.volume_kg;
    t.sets += s.set_count;
    t.reps += s.reps;
  }
}

/** Totals over workouts (lifetime totals when given them all). */
export function totalsOf(workouts: readonly LoggedWorkout[], ctx: StatsContext): Totals {
  const t = emptyTotals();
  for (const w of workouts) addWorkout(t, w, ctx);
  return t;
}
