import type { BodyWeight, LoggedExercise, LoggedWorkout, SetType, WeekStart } from '@macrotracker/shared';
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
}

const instant = (col: typeof s.fitWorkouts.startedAt) => sql`(${col})::timestamptz`;

/** Live workouts with their live exercises and sets, oldest first. */
export async function loadLoggedWorkouts(
  tx: Tx,
  userId: string,
  opts: LoadOptions = {},
): Promise<LoggedWorkout[]> {
  if (opts.exerciseIds?.length === 0) return [];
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
