import type { LoggedWorkout } from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import { byPosition, emptySet, newWorkoutRow } from './session';
import type {
  LibraryExercise,
  OpContext,
  Prefs,
  RoutineExerciseRow,
  RoutineRow,
  RoutineSetRow,
  Session,
  WorkoutExerciseRow,
  WorkoutSetRow,
} from './types';

/*
 * Starting a workout from a routine: its exercises and sets become the
 * session's rows, each set with a target and the reason for it.
 *
 * The targets come from a TargetFn. Until the progression engine
 * (packages/shared/src/fitness/progression.ts, server phase F5) exists, it's
 * `routineTargets`: the routine's own weights and reps. The engine plugs in
 * here with the same inputs (the exercise's history, the user's units and
 * rounding step) and nothing else changes.
 */

export interface SetTarget {
  weight_kg: number | null;
  reps: number | null;
  reason: string | null;
}

export interface TargetInput {
  routineExercise: RoutineExerciseRow;
  /** In position order. */
  routineSets: readonly RoutineSetRow[];
  exercise: LibraryExercise | undefined;
  /** Every local workout (finished ones are the history). */
  history: readonly LoggedWorkout[];
  prefs: Prefs;
}

/** One target per routine set, in the same order. */
export type TargetFn = (input: TargetInput) => SetTarget[];

export const ROUTINE_TARGET_REASON = 'Routine target';

/**
 * The title of an exercise the library doesn't know yet (a catalog exercise
 * before the catalog is cached). The live session replaces it once it does.
 */
export const PLACEHOLDER_TITLE = 'Exercise';

/** The last title an exercise was logged under, newest workout first. */
export function loggedTitle(history: readonly LoggedWorkout[], exerciseId: string): string | undefined {
  const newest = [...history].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  for (const w of newest) {
    const e = w.exercises.find((x) => x.exercise_id === exerciseId && x.title !== PLACEHOLDER_TITLE);
    if (e) return e.title;
  }
  return undefined;
}

/** The routine's own weights and reps (the top of a rep range). */
export const routineTargets: TargetFn = ({ routineSets }) =>
  routineSets.map((s) => {
    const reps = s.reps_max ?? s.reps_min;
    return {
      weight_kg: s.weight_kg,
      reps,
      reason: s.weight_kg !== null || reps !== null ? ROUTINE_TARGET_REASON : null,
    };
  });

export interface RoutinePlanInput {
  routine: RoutineRow;
  routineExercises: readonly RoutineExerciseRow[];
  routineSets: readonly RoutineSetRow[];
  library: ReadonlyMap<string, LibraryExercise>;
  history: readonly LoggedWorkout[];
  prefs: Prefs;
  startedAt: number;
  localDate: string;
  targets?: TargetFn;
}

export function startFromRoutine(
  input: RoutinePlanInput,
  ctx: OpContext,
): { session: Session; writes: LocalWrite[] } {
  const targets = input.targets ?? routineTargets;
  const workout = newWorkoutRow({
    id: ctx.uuid(),
    title: input.routine.title,
    startedAt: input.startedAt,
    localDate: input.localDate,
    routineId: input.routine.id,
  });
  const exercises: WorkoutExerciseRow[] = [];
  const sets: WorkoutSetRow[] = [];
  const mine = byPosition(input.routineExercises.filter((e) => e.routine_id === input.routine.id));
  mine.forEach((re, i) => {
    const lib = input.library.get(re.exercise_id);
    const ex: WorkoutExerciseRow = {
      id: ctx.uuid(),
      workout_id: workout.id,
      exercise_id: re.exercise_id,
      exercise_title: lib?.title ?? loggedTitle(input.history, re.exercise_id) ?? PLACEHOLDER_TITLE,
      substituted_for: null,
      position: i,
      superset_group: re.superset_group,
      notes: re.notes,
    };
    exercises.push(ex);
    const rs = byPosition(input.routineSets.filter((s) => s.routine_exercise_id === re.id));
    const t = targets({
      routineExercise: re,
      routineSets: rs,
      exercise: lib,
      history: input.history,
      prefs: input.prefs,
    });
    rs.forEach((r, j) => {
      const target = t[j];
      sets.push({
        ...emptySet(ctx.uuid(), ex.id, j, r.type),
        target_weight_kg: target?.weight_kg ?? null,
        target_reps: target?.reps ?? null,
        target_reason: target?.reason ?? null,
      });
    });
    if (rs.length === 0) sets.push(emptySet(ctx.uuid(), ex.id, 0));
  });
  const writes: LocalWrite[] = [
    { table: 'fit_workouts', op: 'upsert', row: { ...workout } },
    ...exercises.map((row): LocalWrite => ({
      table: 'fit_workout_exercises',
      op: 'upsert',
      row: { ...row },
    })),
    ...sets.map((row): LocalWrite => ({ table: 'fit_workout_sets', op: 'upsert', row: { ...row } })),
  ];
  return { session: { workout, exercises, sets }, writes };
}

/**
 * The routine exercise a workout exercise came from (for its rest time and
 * backups): the routine's exercise with the planned id, the n-th of them when
 * a routine lists one exercise twice.
 */
export function routineExerciseFor(
  s: Session,
  workoutExerciseId: string,
  routineExercises: readonly RoutineExerciseRow[],
): RoutineExerciseRow | null {
  if (!s.workout.routine_id) return null;
  const order = byPosition(s.exercises);
  const ex = order.find((e) => e.id === workoutExerciseId);
  if (!ex) return null;
  const planned = ex.substituted_for ?? ex.exercise_id;
  const nth = order.filter(
    (e) => e.position < ex.position && (e.substituted_for ?? e.exercise_id) === planned,
  ).length;
  const candidates = byPosition(
    routineExercises.filter((r) => r.routine_id === s.workout.routine_id && r.exercise_id === planned),
  );
  return candidates[nth] ?? candidates[0] ?? null;
}
