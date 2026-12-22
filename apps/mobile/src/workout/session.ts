import { type SetType, isWorkingSet, units, warmupSets } from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import { FIELDS } from './fields';
import type {
  LibraryExercise,
  OpContext,
  Prefs,
  Session,
  WorkoutExerciseRow,
  WorkoutRow,
  WorkoutSetRow,
} from './types';

/*
 * The live workout's edits, as pure functions: each takes the session and
 * returns the local writes that make the change (upserts of whole rows,
 * deletes by id). `applyWrites` folds them into the in-memory session, and the
 * store writes the same list to SQLite and the outbox in one transaction.
 */

export type Writes = LocalWrite[];

const iso = (ms: number) => new Date(ms).toISOString();

const upsertWorkout = (row: WorkoutRow): LocalWrite => ({
  table: 'fit_workouts',
  op: 'upsert',
  row: { ...row },
});
const upsertExercise = (row: WorkoutExerciseRow): LocalWrite => ({
  table: 'fit_workout_exercises',
  op: 'upsert',
  row: { ...row },
});
const upsertSet = (row: WorkoutSetRow): LocalWrite => ({
  table: 'fit_workout_sets',
  op: 'upsert',
  row: { ...row },
});

export const byPosition = <T extends { position: number; id: string }>(xs: readonly T[]): T[] =>
  [...xs].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The session's exercises in order. */
export const exercisesOf = (s: Session) => byPosition(s.exercises);

/** An exercise's sets in order. */
export const setsOf = (s: Session, exerciseId: string) =>
  byPosition(s.sets.filter((x) => x.workout_exercise_id === exerciseId));

/** Folds writes into the session (rows of other workouts are ignored). */
export function applyWrites(s: Session, writes: Writes): Session {
  let { workout, exercises, sets } = s;
  for (const w of writes) {
    if (w.op === 'delete') {
      if (w.table === 'fit_workout_exercises') exercises = exercises.filter((e) => e.id !== w.id);
      else if (w.table === 'fit_workout_sets') sets = sets.filter((x) => x.id !== w.id);
      continue;
    }
    if (w.table === 'fit_workouts' && w.row.id === workout.id) workout = w.row as WorkoutRow;
    else if (w.table === 'fit_workout_exercises') {
      const row = w.row as WorkoutExerciseRow;
      if (row.workout_id !== workout.id) continue;
      exercises = [...exercises.filter((e) => e.id !== row.id), row];
    } else if (w.table === 'fit_workout_sets') {
      const row = w.row as WorkoutSetRow;
      if (!exercises.some((e) => e.id === row.workout_exercise_id)) continue;
      sets = [...sets.filter((x) => x.id !== row.id), row];
    }
  }
  return { workout, exercises, sets };
}

/**
 * Positions 0, 1, 2… in the given order: writes for the rows that are new
 * (`fresh`) or whose position changes.
 */
function place<T extends { id: string; position: number }>(
  rows: readonly T[],
  up: (row: T) => LocalWrite,
  fresh: ReadonlySet<string> = new Set(),
): Writes {
  const out: Writes = [];
  rows.forEach((r, i) => {
    if (fresh.has(r.id) || r.position !== i) out.push(up({ ...r, position: i }));
  });
  return out;
}

/** Writes for the exercises, in their new order, whose position or superset changed. */
function exerciseChanges(
  before: readonly WorkoutExerciseRow[],
  order: readonly WorkoutExerciseRow[],
): Writes {
  const was = new Map(before.map((e) => [e.id, e]));
  const out: Writes = [];
  order.forEach((e, i) => {
    const old = was.get(e.id);
    if (!old || old.position !== i || old.superset_group !== e.superset_group) {
      out.push(upsertExercise({ ...e, position: i }));
    }
  });
  return out;
}

/** A superset of one is no superset: clears the group of an exercise left alone in it. */
function dissolveLoneGroups(ordered: readonly WorkoutExerciseRow[]): WorkoutExerciseRow[] {
  const count = new Map<number, number>();
  for (const e of ordered) {
    if (e.superset_group !== null) count.set(e.superset_group, (count.get(e.superset_group) ?? 0) + 1);
  }
  return ordered.map((e) =>
    e.superset_group !== null && count.get(e.superset_group) === 1 ? { ...e, superset_group: null } : e,
  );
}

// ── workouts ──

export interface NewWorkout {
  id: string;
  title: string;
  /** Device clock, ms. */
  startedAt: number;
  /** The user's local day (YYYY-MM-DD). */
  localDate: string;
  routineId?: string | null;
  /** The active gym it's done at (`fit_workouts.gym_id`). */
  gymId?: string | null;
}

export function newWorkoutRow(w: NewWorkout): WorkoutRow {
  return {
    id: w.id,
    routine_id: w.routineId ?? null,
    schedule_slot: null,
    title: w.title,
    notes: null,
    started_at: iso(w.startedAt),
    ended_at: null,
    local_date: w.localDate,
    gym_id: w.gymId ?? null,
  };
}

/** An empty workout ("Start Empty Workout"). */
export function quickStart(w: NewWorkout): { session: Session; writes: Writes } {
  const workout = newWorkoutRow(w);
  return { session: { workout, exercises: [], sets: [] }, writes: [upsertWorkout(workout)] };
}

export function emptySet(
  id: string,
  exerciseId: string,
  position: number,
  type: SetType = 'normal',
): WorkoutSetRow {
  return {
    id,
    workout_exercise_id: exerciseId,
    position,
    type,
    weight_kg: null,
    reps: null,
    duration_s: null,
    distance_m: null,
    rpe: null,
    rir: null,
    custom_metric: null,
    completed_at: null,
    target_weight_kg: null,
    target_reps: null,
    target_reason: null,
  };
}

export function renameWorkout(s: Session, patch: { title?: string; notes?: string | null }): Writes {
  return [upsertWorkout({ ...s.workout, ...patch })];
}

/**
 * Finishing: stamps `ended_at` (never before the start) with the title and
 * notes, and drops what wasn't done: sets never completed, then exercises
 * left with no sets.
 */
export function finishWorkout(
  s: Session,
  f: { endedAt: number; title: string; notes: string | null },
): Writes {
  const writes: Writes = [];
  const done = new Set(s.sets.filter((x) => x.completed_at !== null).map((x) => x.id));
  for (const set of s.sets)
    if (!done.has(set.id)) writes.push({ table: 'fit_workout_sets', op: 'delete', id: set.id });
  const kept = exercisesOf(s).filter((e) =>
    s.sets.some((x) => x.workout_exercise_id === e.id && done.has(x.id)),
  );
  for (const e of s.exercises) {
    if (!kept.includes(e)) writes.push({ table: 'fit_workout_exercises', op: 'delete', id: e.id });
  }
  writes.push(...place(kept, upsertExercise));
  for (const e of kept) {
    writes.push(
      ...place(
        setsOf(s, e.id).filter((x) => done.has(x.id)),
        upsertSet,
      ),
    );
  }
  const ended = Math.max(f.endedAt, Date.parse(s.workout.started_at));
  const title = f.title.trim() || s.workout.title;
  writes.push(upsertWorkout({ ...s.workout, title, notes: f.notes?.trim() || null, ended_at: iso(ended) }));
  return writes;
}

/** Throws the session away: every set, exercise and the workout itself. */
export function discardWorkout(s: Session): Writes {
  return [
    ...s.sets.map((x): LocalWrite => ({ table: 'fit_workout_sets', op: 'delete', id: x.id })),
    ...s.exercises.map((e): LocalWrite => ({ table: 'fit_workout_exercises', op: 'delete', id: e.id })),
    { table: 'fit_workouts', op: 'delete', id: s.workout.id },
  ];
}

// ── exercises ──

export function addExercise(s: Session, ex: LibraryExercise, ctx: OpContext): Writes {
  const row: WorkoutExerciseRow = {
    id: ctx.uuid(),
    workout_id: s.workout.id,
    exercise_id: ex.id,
    exercise_title: ex.title,
    substituted_for: null,
    position: s.exercises.length,
    superset_group: null,
    notes: null,
  };
  return [upsertExercise(row), upsertSet(emptySet(ctx.uuid(), row.id, 0))];
}

/** Rows a delete took away, to put back with `restore` (undo). */
export interface Removed {
  exercises: WorkoutExerciseRow[];
  sets: WorkoutSetRow[];
  /** Other rows the delete changed (a superset partner left alone), as they were. */
  changed?: WorkoutExerciseRow[];
}

export function removeExercise(s: Session, exerciseId: string): { writes: Writes; removed: Removed } {
  const ex = s.exercises.find((e) => e.id === exerciseId);
  if (!ex) return { writes: [], removed: { exercises: [], sets: [] } };
  const sets = setsOf(s, exerciseId);
  const writes: Writes = [
    ...sets.map((x): LocalWrite => ({ table: 'fit_workout_sets', op: 'delete', id: x.id })),
    { table: 'fit_workout_exercises', op: 'delete', id: exerciseId },
  ];
  const rest = exercisesOf(s).filter((e) => e.id !== exerciseId);
  const after = dissolveLoneGroups(rest);
  writes.push(...exerciseChanges(s.exercises, after));
  const changed = rest.filter((e, i) => e.superset_group !== after[i]!.superset_group);
  return { writes, removed: { exercises: [ex], sets, changed } };
}

/** Puts deleted rows back where they were (undo of a delete). */
export function restore(s: Session, removed: Removed): Writes {
  const writes: Writes = [];
  // Rows the delete changed get their old superset back.
  const was = new Map((removed.changed ?? []).map((e) => [e.id, e]));
  const regrouped = new Set<string>();
  const current = exercisesOf(s).map((e) => {
    const old = was.get(e.id);
    if (!old || old.superset_group === e.superset_group) return e;
    regrouped.add(e.id);
    return { ...e, superset_group: old.superset_group };
  });
  // Restored rows go back at their old positions, ahead of the rows now there.
  const placeExercises = [
    ...removed.exercises.map((e) => ({ row: e, key: e.position - 0.5 })),
    ...current
      .filter((e) => !removed.exercises.some((r) => r.id === e.id))
      .map((e, i) => ({ row: e, key: i })),
  ].sort((a, b) => a.key - b.key);
  writes.push(
    ...place(
      placeExercises.map((p) => p.row),
      upsertExercise,
      new Set([...removed.exercises.map((e) => e.id), ...regrouped]),
    ),
  );
  const exerciseIds = new Set([...s.exercises.map((e) => e.id), ...removed.exercises.map((e) => e.id)]);
  const touched = new Set(removed.sets.map((x) => x.workout_exercise_id));
  for (const exId of touched) {
    if (!exerciseIds.has(exId)) continue;
    const back = removed.sets.filter((x) => x.workout_exercise_id === exId);
    const order = [
      ...back.map((x) => ({ row: x, key: x.position - 0.5 })),
      ...setsOf(s, exId)
        .filter((x) => !back.some((b) => b.id === x.id))
        .map((x, i) => ({ row: x, key: i })),
    ].sort((a, b) => a.key - b.key);
    writes.push(
      ...place(
        order.map((p) => p.row),
        upsertSet,
        new Set(back.map((x) => x.id)),
      ),
    );
  }
  return writes;
}

/**
 * Exercises logged under the placeholder title (started before the library
 * knew them) take their library title once it's known.
 */
export function retitle(
  s: Session,
  titleOf: (exerciseId: string) => string | undefined,
  placeholder: string,
): Writes {
  const out: Writes = [];
  for (const e of s.exercises) {
    if (e.exercise_title !== placeholder) continue;
    const title = titleOf(e.exercise_id);
    if (title && title !== placeholder) out.push(upsertExercise({ ...e, exercise_title: title }));
  }
  return out;
}

/** Moves an exercise one place up (-1) or down (+1). */
export function moveExercise(s: Session, exerciseId: string, by: -1 | 1): Writes {
  const order = exercisesOf(s);
  const i = order.findIndex((e) => e.id === exerciseId);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return [];
  [order[i], order[j]] = [order[j]!, order[i]!];
  return place(order, upsertExercise);
}

/**
 * Joins an exercise and the next one in a superset (the next one's group, or
 * a new one), or takes it out of its superset.
 */
export function toggleSuperset(s: Session, exerciseId: string): Writes {
  const order = exercisesOf(s);
  const i = order.findIndex((e) => e.id === exerciseId);
  const ex = order[i];
  if (!ex) return [];
  if (ex.superset_group !== null) {
    const left = order.map((e) => (e.id === ex.id ? { ...e, superset_group: null } : e));
    return exerciseChanges(s.exercises, dissolveLoneGroups(left));
  }
  const next = order[i + 1];
  if (!next) return [];
  const group = next.superset_group ?? Math.max(0, ...order.map((e) => (e.superset_group ?? -1) + 1));
  const writes: Writes = [upsertExercise({ ...ex, superset_group: group })];
  if (next.superset_group === null) writes.push(upsertExercise({ ...next, superset_group: group }));
  return writes;
}

/**
 * Swaps in another exercise (a backup when the machine is taken). The planned
 * sets and reps carry over, weights are cleared (they were for the other
 * exercise), and `substituted_for` keeps the planned one; swapping back to it
 * clears that. Only before any of its sets is done.
 */
export function swapExercise(s: Session, exerciseId: string, to: LibraryExercise): Writes {
  const ex = s.exercises.find((e) => e.id === exerciseId);
  if (!ex || ex.exercise_id === to.id) return [];
  const sets = setsOf(s, exerciseId);
  if (sets.some((x) => x.completed_at !== null)) return [];
  const planned = ex.substituted_for ?? ex.exercise_id;
  const writes: Writes = [
    upsertExercise({
      ...ex,
      exercise_id: to.id,
      exercise_title: to.title,
      substituted_for: to.id === planned ? null : planned,
    }),
  ];
  for (const x of sets) {
    if (x.weight_kg === null && x.target_weight_kg === null) continue;
    writes.push(upsertSet({ ...x, weight_kg: null, target_weight_kg: null }));
  }
  return writes;
}

// ── sets ──

/** A new set after the last one: the same type and target as it, nothing entered. */
export function addSet(s: Session, exerciseId: string, ctx: OpContext): Writes {
  const sets = setsOf(s, exerciseId);
  const last = sets.filter((x) => x.type !== 'warmup').at(-1) ?? sets.at(-1);
  const row = emptySet(ctx.uuid(), exerciseId, sets.length, last?.type ?? 'normal');
  if (last) {
    row.target_weight_kg = last.target_weight_kg;
    row.target_reps = last.target_reps;
    row.target_reason = last.target_reason;
  }
  return [upsertSet(row)];
}

/** A copy of a set (its values and target, not done yet) right after it. */
export function copySet(s: Session, setId: string, ctx: OpContext): Writes {
  const set = s.sets.find((x) => x.id === setId);
  if (!set) return [];
  const sets = setsOf(s, set.workout_exercise_id);
  const copy: WorkoutSetRow = { ...set, id: ctx.uuid(), completed_at: null };
  const i = sets.findIndex((x) => x.id === setId);
  const order = [...sets.slice(0, i + 1), copy, ...sets.slice(i + 1)];
  return place(order, upsertSet, new Set([copy.id]));
}

export function removeSet(s: Session, setId: string): { writes: Writes; removed: Removed } {
  const set = s.sets.find((x) => x.id === setId);
  if (!set) return { writes: [], removed: { exercises: [], sets: [] } };
  const rest = setsOf(s, set.workout_exercise_id).filter((x) => x.id !== setId);
  return {
    writes: [{ table: 'fit_workout_sets', op: 'delete', id: setId }, ...place(rest, upsertSet)],
    removed: { exercises: [], sets: [set] },
  };
}

export type SetPatch = Partial<
  Pick<
    WorkoutSetRow,
    'type' | 'weight_kg' | 'reps' | 'duration_s' | 'distance_m' | 'rpe' | 'rir' | 'custom_metric'
  >
>;

export function updateSet(s: Session, setId: string, patch: SetPatch): Writes {
  const set = s.sets.find((x) => x.id === setId);
  if (!set) return [];
  const next = { ...set, ...patch };
  return Object.keys(patch).some((k) => next[k as keyof SetPatch] !== set[k as keyof SetPatch])
    ? [upsertSet(next)]
    : [];
}

/** What the Previous column has for a set, to fill it from when there's no target. */
export interface Fallback {
  weight_kg: number | null;
  reps: number | null;
  duration_s: number | null;
  distance_m: number | null;
}

/**
 * Tapping ✓: the values the exercise asks for that are still empty are filled
 * from the target (else from Previous), and `completed_at` is stamped.
 */
export function completeSet(
  s: Session,
  setId: string,
  ex: Pick<LibraryExercise, 'type'>,
  at: number,
  previous: Fallback | null = null,
): Writes {
  const set = s.sets.find((x) => x.id === setId);
  if (!set || set.completed_at !== null) return [];
  const fields = FIELDS[ex.type];
  const next: WorkoutSetRow = { ...set, completed_at: iso(at) };
  if (fields.includes('weight') && next.weight_kg === null)
    next.weight_kg = set.target_weight_kg ?? previous?.weight_kg ?? null;
  if (fields.includes('reps') && next.reps === null) next.reps = set.target_reps ?? previous?.reps ?? null;
  if (fields.includes('duration') && next.duration_s === null) next.duration_s = previous?.duration_s ?? null;
  if (fields.includes('distance') && next.distance_m === null) next.distance_m = previous?.distance_m ?? null;
  return [upsertSet(next)];
}

export function uncompleteSet(s: Session, setId: string): Writes {
  const set = s.sets.find((x) => x.id === setId);
  return set && set.completed_at !== null ? [upsertSet({ ...set, completed_at: null })] : [];
}

/**
 * One tap of the warm-up calculator: warm-up sets worked out from the first
 * working set's weight (entered, else its target), before it. Warm-ups not
 * done yet are replaced, so tapping again after changing the weight redoes them.
 */
export function addWarmups(
  s: Session,
  exerciseId: string,
  ex: Pick<LibraryExercise, 'id' | 'equipment' | 'warmup_scheme'>,
  prefs: Prefs,
  ctx: OpContext,
): Writes {
  const sets = setsOf(s, exerciseId);
  const first = sets.find((x) => isWorkingSet(x));
  const working = first ? (first.weight_kg ?? first.target_weight_kg) : null;
  if (working === null || working <= 0) return [];
  const barKg = ex.equipment === 'barbell' ? undefined : 0;
  const warmups = warmupSets({
    workingKg: working,
    unit: prefs.unit,
    ...prefs.step,
    scheme: ex.warmup_scheme ?? prefs.warmupScheme,
    ...(barKg === undefined ? {} : { barKg }),
    // The active gym's bar and what it can load, when it has plate math for this exercise.
    gym: prefs.gym,
    equipment: ex.equipment,
    exercise_id: ex.id,
  });
  if (warmups.length === 0) return [];
  const writes: Writes = [];
  const stale = sets.filter((x) => x.type === 'warmup' && x.completed_at === null);
  for (const x of stale) writes.push({ table: 'fit_workout_sets', op: 'delete', id: x.id });
  const kept = sets.filter((x) => !stale.includes(x));
  const doneWarmups = kept.filter((x) => x.type === 'warmup');
  const fresh = warmups.map((w) => ({
    ...emptySet(ctx.uuid(), exerciseId, 0, 'warmup'),
    target_weight_kg: w.weight_kg,
    target_reps: w.reps,
    target_reason: `Warm-up, ${Math.round((units.kgToDisplay(w.weight_kg, prefs.unit) / units.kgToDisplay(working, prefs.unit)) * 100)}%`,
  }));
  const order = [...doneWarmups, ...fresh, ...kept.filter((x) => x.type !== 'warmup')];
  writes.push(...place(order, upsertSet, new Set(fresh.map((x) => x.id))));
  return writes;
}
