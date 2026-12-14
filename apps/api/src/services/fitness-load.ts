import {
  E1RM_MAX_REPS,
  RECORD_KINDS,
  WEIGHTED_TYPES,
  type BodyWeight,
  type ExerciseType,
  type LoggedExercise,
  type LoggedWorkout,
  type RecordBests,
  type RecordKind,
  type SetType,
  type WeekStart,
} from '@macrotracker/shared';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import * as s from '../db/schema.js';
import type { DataService } from './data.js';
import { live } from './engine.js';
import type { SyncActor } from './sync.js';

/**
 * Loading logged workouts for `stats.ts`: one query over fit_workouts,
 * their live exercises and live sets, shaped as LoggedWorkout. The
 * statistics themselves are computed in packages/shared (pure), so the
 * server, web and mobile apps agree.
 */

export interface LoadOptions {
  /** Local dates, inclusive. */
  from?: string;
  to?: string;
  /** Only these exercises (and the workouts holding them). */
  exerciseIds?: string[];
  /** Workouts that started at or before this instant. */
  until?: string;
  /** Workouts that started at or after this instant. */
  since?: string;
  /** Only these workouts. */
  workoutIds?: string[];
  /** Also each set's planned target (`target_weight_kg`, `target_reps`), for the progression engine. */
  targets?: boolean;
}

const instant = (col: typeof s.fitWorkouts.startedAt) => sql`(${col})::timestamptz`;

/** Live workouts with their live exercises and sets, oldest first. */
export async function loadLoggedWorkouts(
  tx: Tx,
  userId: string,
  opts: LoadOptions = {},
): Promise<LoggedWorkout[]> {
  if (opts.exerciseIds?.length === 0 || opts.workoutIds?.length === 0) return [];
  const w = s.fitWorkouts;
  const we = s.fitWorkoutExercises;
  const ws = s.fitWorkoutSets;
  const exerciseJoin = and(
    eq(we.userId, userId),
    eq(we.workoutId, w.id),
    isNull(we.deletedAt),
    opts.exerciseIds ? inArray(we.exerciseId, opts.exerciseIds) : undefined,
  );
  const where: (SQL | undefined)[] = [
    live(w, userId),
    opts.from ? gte(w.localDate, opts.from) : undefined,
    opts.to ? lte(w.localDate, opts.to) : undefined,
    opts.until ? sql`${instant(w.startedAt)} <= ${opts.until}::timestamptz` : undefined,
    opts.since ? sql`${instant(w.startedAt)} >= ${opts.since}::timestamptz` : undefined,
    opts.workoutIds ? inArray(w.id, opts.workoutIds) : undefined,
  ];
  const base = tx
    .select({
      id: w.id,
      title: w.title,
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      localDate: w.localDate,
      exId: we.id,
      exerciseId: we.exerciseId,
      exerciseTitle: we.exerciseTitle,
      exPosition: we.position,
      setId: ws.id,
      setPosition: ws.position,
      type: ws.type,
      weightKg: ws.weightKg,
      reps: ws.reps,
      durationS: ws.durationS,
      distanceM: ws.distanceM,
      rpe: ws.rpe,
      rir: ws.rir,
      targetWeightKg: ws.targetWeightKg,
      targetReps: ws.targetReps,
    })
    .from(w);
  const joined = opts.exerciseIds ? base.innerJoin(we, exerciseJoin) : base.leftJoin(we, exerciseJoin);
  const rows = await joined
    .leftJoin(ws, and(eq(ws.userId, userId), eq(ws.workoutExerciseId, we.id), isNull(ws.deletedAt)))
    .where(and(...where))
    .orderBy(asc(instant(w.startedAt)), asc(w.id));

  const workouts = new Map<string, LoggedWorkout>();
  const exercises = new Map<string, LoggedExercise>();
  for (const r of rows) {
    let wo = workouts.get(r.id);
    if (!wo) {
      wo = {
        id: r.id,
        title: r.title,
        started_at: r.startedAt,
        ended_at: r.endedAt,
        local_date: r.localDate,
        exercises: [],
      };
      workouts.set(r.id, wo);
    }
    if (r.exId === null || r.exerciseId === null) continue;
    let ex = exercises.get(r.exId);
    if (!ex) {
      ex = { exercise_id: r.exerciseId, title: r.exerciseTitle ?? '', position: r.exPosition ?? 0, sets: [] };
      exercises.set(r.exId, ex);
      wo.exercises.push(ex);
    }
    if (r.setId === null) continue;
    ex.sets.push({
      id: r.setId,
      position: r.setPosition ?? 0,
      type: (r.type ?? 'normal') as SetType,
      weight_kg: r.weightKg,
      reps: r.reps,
      duration_s: r.durationS,
      distance_m: r.distanceM,
      rpe: r.rpe,
      rir: r.rir,
      ...(opts.targets ? { target_weight_kg: r.targetWeightKg, target_reps: r.targetReps } : {}),
    });
  }
  return [...workouts.values()];
}

/** The local dates with a workout, up to `to` (for streaks). */
export async function workoutDates(tx: Tx, userId: string, to?: string): Promise<string[]> {
  const w = s.fitWorkouts;
  const rows = await tx
    .selectDistinct({ date: w.localDate })
    .from(w)
    .where(and(live(w, userId), to ? lte(w.localDate, to) : undefined));
  return rows.map((r) => r.date);
}

/** The active schedule's week start, else Monday. */
export async function scheduleWeekStart(tx: Tx, userId: string): Promise<WeekStart> {
  const [row] = await tx
    .select({ weekStart: s.fitSchedule.weekStart })
    .from(s.fitSchedule)
    .where(and(live(s.fitSchedule, userId), eq(s.fitSchedule.active, true)))
    .orderBy(desc(s.fitSchedule.changedAt))
    .limit(1);
  return row?.weekStart === 'sun' ? 'sun' : 'mon';
}

/** Every weigh-in, through the macro DataService (body weight lives in the macro `weights` table). */
export async function bodyWeights(macro: DataService, actor: SyncActor): Promise<BodyWeight[]> {
  const rows = await macro.weights(actor, '1900-01-01', '9999-12-31');
  return rows.map((r) => ({ date: r.date, weight_kg: r.weight_kg }));
}

/**
 * Weigh-ins for statistics on workouts dated `from`–`to`: those dates, plus
 * the whole last date with a weigh-in before them and the first after, so
 * `StatsContext.bodyWeightOn` answers every date in the range exactly as it
 * would with every weigh-in. Read in the caller's snapshot, in
 * `DataService.weights`' order (date, then entry time).
 */
export async function bodyWeightsAround(
  tx: Tx,
  userId: string,
  from: string,
  to: string,
): Promise<BodyWeight[]> {
  const e = s.weightEntries;
  const edge = (cmp: SQL, agg: 'max' | 'min') =>
    sql`(select ${sql.raw(agg)}(${e.localDate}) from ${e} where ${and(live(e, userId), cmp)})`;
  const rows = await tx
    .select({ date: e.localDate, weightKg: e.weightKg })
    .from(e)
    .where(
      and(
        live(e, userId),
        sql`${e.localDate} >= coalesce(${edge(sql`${e.localDate} < ${from}::date`, 'max')}, ${from}::date)`,
        sql`${e.localDate} <= coalesce(${edge(sql`${e.localDate} > ${to}::date`, 'min')}, ${to}::date)`,
      ),
    )
    .orderBy(asc(e.localDate), asc(e.createdAt));
  return rows.map((r) => ({ date: r.date, weight_kg: r.weightKg }));
}

/**
 * A float8 as its 8 bytes in hex: exact whatever `extra_float_digits` is
 * (the text form can round a computed value).
 */
const bits = (x: SQL) => sql`encode(float8send(${x}), 'hex')`;

/**
 * Each exercise's `recordBests` over every workout before `before` (by start
 * instant, then id: the order records are set in), worked out in one
 * aggregate query instead of loading the history. It mirrors `sessionsOf`
 * in packages/shared/src/fitness/stats.ts: working sets only; the exercise
 * type comes from `types` (the library now, as `StatsContext.info`); body
 * weight is the last weigh-in on or before the workout's date, else the
 * first one; float4 values are read through text, as the driver does, so
 * they're the ones JavaScript sees (whatever `extra_float_digits` is), and session volume adds up in position
 * order, so the sums match to the last bit. Derived from the sets on every
 * call, never stored: ~0.1–0.15 s for five heavy years of a dozen
 * exercises (fitness-perf.test.ts).
 */
export async function priorRecordBests(
  tx: Tx,
  userId: string,
  types: ReadonlyMap<string, ExerciseType>,
  before: { startedAt: string; id: string },
): Promise<RecordBests> {
  const out: RecordBests = new Map();
  if (types.size === 0) return out;
  const ids = [...types.keys()];
  const weighted = [...WEIGHTED_TYPES];
  const result = await tx.execute<Record<'exercise_id' | RecordKind, string | null>>(sql`
    with ex(exercise_id, type) as (
      select * from unnest(${sql.param(ids)}::text[], ${sql.param(ids.map((id) => types.get(id)!))}::text[])
    ),
    sets as (
      select we.exercise_id collate "C" as exercise_id, ex.type, w.id collate "C" as workout_id,
             w.local_date, we.position as ex_position, ws.position, ws.reps,
             ws.weight_kg as weight4, (ws.weight_kg::text)::float8 as weight,
             ws.duration_s as duration, ws.distance_m as distance
      from ${s.fitWorkouts} w
      join ${s.fitWorkoutExercises} we
        on we.user_id = w.user_id and we.workout_id = w.id and we.deleted_at is null
      join ex on ex.exercise_id = we.exercise_id
      join ${s.fitWorkoutSets} ws
        on ws.user_id = w.user_id and ws.workout_exercise_id = we.id and ws.deleted_at is null
      where w.user_id = ${userId} and w.deleted_at is null and ws.type <> 'warmup'
        and we.user_id = ${userId} and ws.user_id = ${userId}
        and (w.started_at::timestamptz, w.id collate "C") < (${before.startedAt}::timestamptz, ${before.id} collate "C")
    ),
    dates as (
      select distinct local_date from sets
      where type in ('bodyweight_reps', 'bodyweight_assisted_reps')
    ),
    bw as (
      select d.local_date, coalesce(
        (select (e.weight_kg::text)::float8 from ${s.weightEntries} e
          where e.user_id = ${userId} and e.deleted_at is null and e.local_date <= d.local_date
          order by e.local_date desc, e.created_at desc limit 1),
        (select (e.weight_kg::text)::float8 from ${s.weightEntries} e
          where e.user_id = ${userId} and e.deleted_at is null
          order by e.local_date, e.created_at limit 1),
        0) as kg
      from dates d
    ),
    loaded as (
      select s.*,
        case s.type
          when 'bodyweight_reps' then coalesce(bw.kg, 0) + coalesce(s.weight, 0)
          when 'bodyweight_assisted_reps' then greatest(0, coalesce(bw.kg, 0) - coalesce(s.weight, 0))
          else coalesce(s.weight, 0)
        end as load
      from sets s left join bw on bw.local_date = s.local_date
    ),
    valued as (
      select *, case when reps is null then 0 else load * reps end as volume from loaded
    ),
    sessions as (
      select exercise_id, workout_id,
        max(weight4) filter (where type = any(${sql.param(weighted)}::text[]) and weight4 > 0) as heaviest,
        max(case when reps = 1 then weight else weight * (1 + reps::float8 / 30) end)
          filter (where type = 'weight_reps' and weight > 0 and reps between 1 and ${E1RM_MAX_REPS}) as e1rm,
        max(volume) filter (where volume > 0) as best_set_volume,
        sum(volume order by ex_position, position) as session_volume,
        max(reps) filter (where reps > 0) as most_reps,
        max(duration) filter (where duration > 0) as best_time,
        max(distance) filter (where distance > 0) as longest_distance
      from valued
      group by exercise_id, workout_id
    )
    select exercise_id,
      ${bits(sql`max(heaviest)::text::float8`)} as heaviest,
      ${bits(sql`max(e1rm)`)} as e1rm,
      ${bits(sql`max(best_set_volume)`)} as best_set_volume,
      ${bits(sql`max(session_volume) filter (where session_volume > 0)`)} as session_volume,
      ${bits(sql`max(most_reps)::float8`)} as most_reps,
      ${bits(sql`max(best_time)::text::float8`)} as best_time,
      ${bits(sql`max(longest_distance)::text::float8`)} as longest_distance
    from sessions
    group by exercise_id
  `);
  for (const r of result.rows) {
    const bests: Partial<Record<RecordKind, number>> = {};
    for (const kind of RECORD_KINDS) {
      const v = r[kind];
      if (v !== null && v !== undefined) bests[kind] = Buffer.from(v, 'hex').readDoubleBE(0);
    }
    out.set(String(r.exercise_id), bests);
  }
  return out;
}
