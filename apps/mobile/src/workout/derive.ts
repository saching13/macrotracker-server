import {
  type ExerciseInfo,
  type LoggedWorkout,
  type PreviousSet,
  type RecordBests,
  type RecordKind,
  type StatsContext,
  type Totals,
  type WorkoutPr,
  personalRecords,
  previousSets,
  recordBests,
  statsContext,
  workoutTotals,
} from '@macrotracker/shared';
import { byPosition, exercisesOf } from './session';
import type { LibraryExercise, Session, WorkoutExerciseRow, WorkoutRow, WorkoutSetRow } from './types';

/*
 * What the live workout shows that is derived, never stored: the Previous
 * column, PR badges and the running totals. All of it comes from the shared
 * statistics (packages/shared/src/fitness/stats.ts) over the local database,
 * so it works offline and matches what the server computes later.
 */

/** A workout's rows in the statistics' shape. */
export function toLogged(
  w: WorkoutRow,
  exercises: readonly WorkoutExerciseRow[],
  sets: readonly WorkoutSetRow[],
): LoggedWorkout {
  const bySet = new Map<string, WorkoutSetRow[]>();
  for (const s of sets) {
    const list = bySet.get(s.workout_exercise_id) ?? [];
    list.push(s);
    bySet.set(s.workout_exercise_id, list);
  }
  return {
    id: w.id,
    title: w.title,
    started_at: w.started_at,
    ended_at: w.ended_at,
    local_date: w.local_date,
    exercises: byPosition(exercises).map((e) => ({
      exercise_id: e.exercise_id,
      title: e.exercise_title,
      position: e.position,
      sets: byPosition(bySet.get(e.id) ?? []).map((s) => ({
        id: s.id,
        type: s.type,
        position: s.position,
        weight_kg: s.weight_kg,
        reps: s.reps,
        duration_s: s.duration_s,
        distance_m: s.distance_m,
        rpe: s.rpe,
        rir: s.rir,
        // What it was planned with: the progression engine judges a session against these.
        target_weight_kg: s.target_weight_kg,
        target_reps: s.target_reps,
      })),
    })),
  };
}

/** Every workout in the local tables, grouped (the history the statistics walk). */
export function groupWorkouts(
  workouts: readonly WorkoutRow[],
  exercises: readonly WorkoutExerciseRow[],
  sets: readonly WorkoutSetRow[],
): LoggedWorkout[] {
  const exByWorkout = new Map<string, WorkoutExerciseRow[]>();
  for (const e of exercises) {
    const list = exByWorkout.get(e.workout_id) ?? [];
    list.push(e);
    exByWorkout.set(e.workout_id, list);
  }
  const workoutOf = new Map(exercises.map((e) => [e.id, e.workout_id]));
  const setsByWorkout = new Map<string, WorkoutSetRow[]>();
  for (const s of sets) {
    const wid = workoutOf.get(s.workout_exercise_id);
    if (!wid) continue;
    const list = setsByWorkout.get(wid) ?? [];
    list.push(s);
    setsByWorkout.set(wid, list);
  }
  return workouts.map((w) => toLogged(w, exByWorkout.get(w.id) ?? [], setsByWorkout.get(w.id) ?? []));
}

export function libraryContext(library: ReadonlyMap<string, LibraryExercise>): StatsContext {
  const info = new Map<string, ExerciseInfo>();
  for (const [id, e] of library) {
    info.set(id, {
      title: e.title,
      type: e.type,
      primary_muscle: e.primary_muscle,
      secondary_muscles: e.secondary_muscles,
    });
  }
  return statsContext({ exercises: info });
}

/** The session as the statistics see it so far: only sets that are done count. */
export function doneSoFar(s: Session): LoggedWorkout {
  return toLogged(
    s.workout,
    s.exercises,
    s.sets.filter((x) => x.completed_at !== null),
  );
}

/** Previous-column values by set id ("–" where null). */
export function previousBySet(
  s: Session,
  history: readonly LoggedWorkout[],
): Map<string, PreviousSet | null> {
  const current = toLogged(s.workout, s.exercises, s.sets);
  const prev = previousSets(current, history);
  const out = new Map<string, PreviousSet | null>();
  current.exercises.forEach((e, i) => e.sets.forEach((set, j) => out.set(set.id, prev[i]?.[j] ?? null)));
  return out;
}

/**
 * The bests before this session: what its sets have to beat. Only finished
 * workouts that started before it count (as `personalRecords` judges them).
 */
export function priorBests(s: Session, history: readonly LoggedWorkout[], ctx: StatsContext): RecordBests {
  const start = Date.parse(s.workout.started_at);
  const before = history.filter(
    (w) =>
      w.id !== s.workout.id &&
      w.ended_at !== null &&
      (Date.parse(w.started_at) < start || (Date.parse(w.started_at) === start && w.id < s.workout.id)),
  );
  return recordBests(before, ctx);
}

export interface LivePrs {
  /** Record kinds each set holds. */
  bySet: Map<string, RecordKind[]>;
  /** Session-volume records, by workout exercise row id (the first card of that exercise). */
  byExercise: Map<string, RecordKind[]>;
  list: WorkoutPr[];
}

/** The PRs the done sets have set so far, judged against `prior`. */
export function livePrs(s: Session, ctx: StatsContext, prior: RecordBests): LivePrs {
  return prsLayout(s, personalRecords([doneSoFar(s)], ctx, prior).get(s.workout.id) ?? []);
}

/** A workout's PRs placed on its sets and (session volume) on the first card of the exercise. */
export function prsLayout(s: Session, prs: readonly WorkoutPr[]): LivePrs {
  const bySet = new Map<string, RecordKind[]>();
  const byExercise = new Map<string, RecordKind[]>();
  const firstCard = new Map<string, string>();
  for (const e of exercisesOf(s)) if (!firstCard.has(e.exercise_id)) firstCard.set(e.exercise_id, e.id);
  for (const pr of prs) {
    if (pr.set_id) bySet.set(pr.set_id, [...(bySet.get(pr.set_id) ?? []), pr.kind]);
    else {
      const card = firstCard.get(pr.exercise_id);
      if (card) byExercise.set(card, [...(byExercise.get(card) ?? []), pr.kind]);
    }
  }
  return { bySet, byExercise, list: [...prs] };
}

/** Duration (to `now`, or the end), volume and working sets of what's done. */
export function liveTotals(s: Session, ctx: StatsContext, now: number): Totals {
  const t = workoutTotals(doneSoFar(s), ctx);
  const end = s.workout.ended_at ? Date.parse(s.workout.ended_at) : now;
  t.duration_s = Math.max(0, (end - Date.parse(s.workout.started_at)) / 1000);
  return t;
}

export const RECORD_LABEL: Record<RecordKind, string> = {
  heaviest: 'Heaviest weight',
  e1rm: 'Best 1RM',
  best_set_volume: 'Best set volume',
  session_volume: 'Session volume',
  most_reps: 'Most reps',
  best_time: 'Longest time',
  longest_distance: 'Longest distance',
};

/** Sessions open this long ask to be finished or discarded. */
export const STALE_AFTER_MS = 4 * 60 * 60 * 1000;
export const isStale = (s: Session, now: number) => now - Date.parse(s.workout.started_at) > STALE_AFTER_MS;
