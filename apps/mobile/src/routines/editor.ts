import {
  MAX_NESTED_EXERCISES,
  MAX_NESTED_SETS,
  type Progression,
  type ProgressionRule,
  type SetType,
  type WeightUnit,
} from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import { diffRows } from '../workout/diff';
import { nextRoutinePosition } from './list';
import { byPosition, exercisesOf, setsOf } from '../workout/session';
import type {
  LibraryExercise,
  RoutineExerciseRow,
  RoutineFolderRow,
  RoutineRow,
  RoutineSetRow,
  Session,
} from '../workout/types';

/*
 * The routine editor's operations, pure: each takes the draft (a routine with
 * its exercises and sets, in memory) and returns the changed draft. Save
 * writes the difference from the stored rows through the store in one
 * transaction (`saveRoutineWrites`), so retries and other phones see one
 * routine, never half of one.
 *
 * The rules are the server's for a nested routine (F2): at most 30 exercises
 * with 20 sets each, at most 20 alternates, a rep range's min no more than
 * its max (the store refuses that row too, through `fitnessRowRule`).
 *
 * The progression rule is stored as entered; the engine that turns it into
 * targets (packages/shared/src/fitness/progression.ts) arrives with server
 * phase F5 and plugs into workout/plan.ts.
 */

export const MAX_EXERCISES = MAX_NESTED_EXERCISES;
export const MAX_SETS = MAX_NESTED_SETS;
export const MAX_ALTERNATES = 20;

export interface RoutineDraft {
  routine: RoutineRow;
  exercises: RoutineExerciseRow[];
  sets: RoutineSetRow[];
}

export interface RoutineData {
  routines: readonly RoutineRow[];
  routineExercises: readonly RoutineExerciseRow[];
  routineSets: readonly RoutineSetRow[];
}

export type Uuid = () => string;

/** A stored routine's rows, or null. */
export function loadRoutine(data: RoutineData, id: string): RoutineDraft | null {
  const routine = data.routines.find((r) => r.id === id);
  if (!routine) return null;
  const exercises = data.routineExercises.filter((e) => e.routine_id === id);
  const ids = new Set(exercises.map((e) => e.id));
  return { routine, exercises, sets: data.routineSets.filter((s) => ids.has(s.routine_exercise_id)) };
}

export function newRoutine(
  id: string,
  o: { title?: string; folderId?: string | null; position: number },
): RoutineDraft {
  return {
    routine: { id, folder_id: o.folderId ?? null, title: o.title ?? '', notes: null, position: o.position },
    exercises: [],
    sets: [],
  };
}

export const exercisesIn = (d: RoutineDraft) => byPosition(d.exercises);
export const setsIn = (d: RoutineDraft, routineExerciseId: string) =>
  byPosition(d.sets.filter((s) => s.routine_exercise_id === routineExerciseId));

export const canAddExercise = (d: RoutineDraft) => d.exercises.length < MAX_EXERCISES;
export const canAddSet = (d: RoutineDraft, routineExerciseId: string) =>
  setsIn(d, routineExerciseId).length < MAX_SETS;

export function emptyRoutineSet(
  id: string,
  routineExerciseId: string,
  position: number,
  type: SetType = 'normal',
): RoutineSetRow {
  return {
    id,
    routine_exercise_id: routineExerciseId,
    position,
    type,
    reps_min: null,
    reps_max: null,
    weight_kg: null,
    duration_s: null,
    distance_m: null,
    rpe_target: null,
    rir_target: null,
  };
}

const renumber = <T extends { id: string; position: number }>(rows: readonly T[]): T[] =>
  rows.map((r, i) => (r.position === i ? r : { ...r, position: i }));

/** Replaces some exercises' rows (by id), keeping the others. */
function withExercises(d: RoutineDraft, changed: readonly RoutineExerciseRow[]): RoutineDraft {
  const by = new Map(changed.map((e) => [e.id, e]));
  return { ...d, exercises: d.exercises.map((e) => by.get(e.id) ?? e) };
}

/** A superset of one is no superset. */
function dissolveLoneGroups(ordered: readonly RoutineExerciseRow[]): RoutineExerciseRow[] {
  const count = new Map<number, number>();
  for (const e of ordered) {
    if (e.superset_group !== null) count.set(e.superset_group, (count.get(e.superset_group) ?? 0) + 1);
  }
  return ordered.map((e) =>
    e.superset_group !== null && count.get(e.superset_group) === 1 ? { ...e, superset_group: null } : e,
  );
}

// ── the routine ──

export function patchRoutine(
  d: RoutineDraft,
  patch: Partial<Pick<RoutineRow, 'title' | 'notes' | 'folder_id'>>,
): RoutineDraft {
  return { ...d, routine: { ...d.routine, ...patch } };
}

// ── exercises ──

/** Adds an exercise at the end with one empty set (no-op at the limit). */
export function addExercise(d: RoutineDraft, ex: Pick<LibraryExercise, 'id'>, uuid: Uuid): RoutineDraft {
  if (!canAddExercise(d)) return d;
  const re: RoutineExerciseRow = {
    id: uuid(),
    routine_id: d.routine.id,
    exercise_id: ex.id,
    alternates: [],
    position: d.exercises.length,
    superset_group: null,
    rest_seconds: null,
    notes: null,
    progression: null,
  };
  return { ...d, exercises: [...d.exercises, re], sets: [...d.sets, emptyRoutineSet(uuid(), re.id, 0)] };
}

export function removeExercise(d: RoutineDraft, id: string): RoutineDraft {
  const rest = exercisesIn(d).filter((e) => e.id !== id);
  return {
    ...d,
    exercises: renumber(dissolveLoneGroups(rest)),
    sets: d.sets.filter((s) => s.routine_exercise_id !== id),
  };
}

export function moveExercise(d: RoutineDraft, id: string, by: -1 | 1): RoutineDraft {
  const order = exercisesIn(d);
  const i = order.findIndex((e) => e.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return d;
  [order[i], order[j]] = [order[j]!, order[i]!];
  return { ...d, exercises: renumber(order) };
}

/** Joins an exercise and the next one in a superset (the next one's, or a new group), or takes it out. */
export function toggleSuperset(d: RoutineDraft, id: string): RoutineDraft {
  const order = exercisesIn(d);
  const i = order.findIndex((e) => e.id === id);
  const ex = order[i];
  if (!ex) return d;
  if (ex.superset_group !== null) {
    const left = order.map((e) => (e.id === id ? { ...e, superset_group: null } : e));
    return { ...d, exercises: dissolveLoneGroups(left) };
  }
  const next = order[i + 1];
  if (!next) return d;
  const group = next.superset_group ?? Math.max(0, ...order.map((e) => (e.superset_group ?? -1) + 1));
  return withExercises(d, [
    { ...ex, superset_group: group },
    { ...next, superset_group: group },
  ]);
}

/** "Superset A", "Superset B"… by group, in the order the groups first appear. */
export function supersetNames(ordered: readonly { superset_group: number | null }[]): Map<number, string> {
  const names = new Map<number, string>();
  for (const e of ordered) {
    if (e.superset_group !== null && !names.has(e.superset_group)) {
      names.set(e.superset_group, `Superset ${String.fromCharCode(65 + (names.size % 26))}`);
    }
  }
  return names;
}

export function patchExercise(
  d: RoutineDraft,
  id: string,
  patch: Partial<Pick<RoutineExerciseRow, 'rest_seconds' | 'notes' | 'progression'>>,
): RoutineDraft {
  const ex = d.exercises.find((e) => e.id === id);
  return ex ? withExercises(d, [{ ...ex, ...patch }]) : d;
}

/** Changes the planned exercise; one it had as a backup stops being one. */
export function replaceExercise(d: RoutineDraft, id: string, exerciseId: string): RoutineDraft {
  const ex = d.exercises.find((e) => e.id === id);
  if (!ex || ex.exercise_id === exerciseId) return d;
  return withExercises(d, [
    { ...ex, exercise_id: exerciseId, alternates: ex.alternates.filter((a) => a !== exerciseId) },
  ]);
}

/** Adds a backup exercise (not the planned one, no repeats, at most 20). */
export function addAlternate(d: RoutineDraft, id: string, exerciseId: string): RoutineDraft {
  const ex = d.exercises.find((e) => e.id === id);
  if (
    !ex ||
    ex.exercise_id === exerciseId ||
    ex.alternates.includes(exerciseId) ||
    ex.alternates.length >= MAX_ALTERNATES
  )
    return d;
  return withExercises(d, [{ ...ex, alternates: [...ex.alternates, exerciseId] }]);
}

export function removeAlternate(d: RoutineDraft, id: string, exerciseId: string): RoutineDraft {
  const ex = d.exercises.find((e) => e.id === id);
  return ex ? withExercises(d, [{ ...ex, alternates: ex.alternates.filter((a) => a !== exerciseId) }]) : d;
}

/** The progression a rule starts with: +2.5 kg (or +5 lb, or +5 s for `time`), 3 misses, 10% deload. */
export function defaultProgression(rule: ProgressionRule, unit: WeightUnit): Progression {
  return {
    rule,
    increment: rule === 'time' ? 5 : unit === 'lb' ? 5 : 2.5,
    increment_unit: rule === 'time' ? 's' : unit,
    stall_limit: 3,
    deload_percent: 10,
  };
}

/** Switches the rule (null: none), keeping the numbers that still fit it. */
export function withRule(
  p: Progression | null,
  rule: ProgressionRule | null,
  unit: WeightUnit,
): Progression | null {
  if (rule === null) return null;
  if (!p) return defaultProgression(rule, unit);
  if ((rule === 'time') !== (p.increment_unit === 's'))
    return {
      ...defaultProgression(rule, unit),
      stall_limit: p.stall_limit,
      deload_percent: p.deload_percent,
    };
  return { ...p, rule };
}

// ── sets ──

/** A set after the last one, with its type and targets (no-op at the limit). */
export function addSet(d: RoutineDraft, routineExerciseId: string, uuid: Uuid): RoutineDraft {
  const sets = setsIn(d, routineExerciseId);
  if (sets.length >= MAX_SETS || !d.exercises.some((e) => e.id === routineExerciseId)) return d;
  const last = sets.filter((s) => s.type !== 'warmup').at(-1) ?? sets.at(-1);
  const row = last
    ? { ...last, id: uuid(), position: sets.length }
    : emptyRoutineSet(uuid(), routineExerciseId, 0);
  return { ...d, sets: [...d.sets, row] };
}

export function removeSet(d: RoutineDraft, setId: string): RoutineDraft {
  const set = d.sets.find((s) => s.id === setId);
  if (!set) return d;
  const rest = renumber(setsIn(d, set.routine_exercise_id).filter((s) => s.id !== setId));
  return {
    ...d,
    sets: [...d.sets.filter((s) => s.routine_exercise_id !== set.routine_exercise_id), ...rest],
  };
}

export type RoutineSetPatch = Partial<
  Pick<
    RoutineSetRow,
    'type' | 'reps_min' | 'reps_max' | 'weight_kg' | 'duration_s' | 'distance_m' | 'rpe_target' | 'rir_target'
  >
>;

export function updateSet(d: RoutineDraft, setId: string, patch: RoutineSetPatch): RoutineDraft {
  return { ...d, sets: d.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)) };
}

// ── checking and saving ──

/** Why the draft can't be saved, or null. `titleOf` names exercises in the message. */
export function checkRoutine(
  d: RoutineDraft,
  titleOf: (exerciseId: string) => string = () => 'An exercise',
): string | null {
  if (!d.routine.title.trim()) return 'Give the routine a name.';
  if (d.exercises.length > MAX_EXERCISES) return `A routine holds at most ${MAX_EXERCISES} exercises.`;
  for (const e of exercisesIn(d)) {
    const sets = setsIn(d, e.id);
    if (sets.length > MAX_SETS) return `${titleOf(e.exercise_id)} has more than ${MAX_SETS} sets.`;
    if (e.alternates.length > MAX_ALTERNATES)
      return `${titleOf(e.exercise_id)} has more than ${MAX_ALTERNATES} backups.`;
    const bad = sets.findIndex((s) => s.reps_min !== null && s.reps_max !== null && s.reps_min > s.reps_max);
    if (bad >= 0)
      return `${titleOf(e.exercise_id)}, set ${bad + 1}: the rep range's low end is above its high end.`;
  }
  return null;
}

/** The draft as it will be saved: title and notes trimmed, positions closed up. */
export function normalizeRoutine(draft: RoutineDraft): RoutineDraft {
  const exercises = renumber(exercisesIn(draft));
  return {
    routine: {
      ...draft.routine,
      title: draft.routine.title.trim(),
      notes: draft.routine.notes?.trim() || null,
    },
    exercises,
    sets: exercises.flatMap((e) => renumber(setsIn(draft, e.id))),
  };
}

/** The writes that save the draft over `original` (null: a new routine). */
export function saveRoutineWrites(original: RoutineDraft | null, draft: RoutineDraft): LocalWrite[] {
  const next = normalizeRoutine(draft);
  const r = diffRows('fit_routines', original ? [original.routine] : [], [next.routine]);
  const e = diffRows('fit_routine_exercises', original?.exercises ?? [], next.exercises);
  const s = diffRows('fit_routine_sets', original?.sets ?? [], next.sets);
  return [...s.deletes, ...e.deletes, ...r.upserts, ...e.upserts, ...s.upserts];
}

/**
 * Whether the draft changes the stored routine, judged against the stored
 * rows put through the same normalization as a save (so a routine stored with
 * an untrimmed title or gaps in its positions doesn't look edited when only
 * opened).
 */
export function routineEdited(original: RoutineDraft, draft: RoutineDraft): boolean {
  return saveRoutineWrites(normalizeRoutine(original), draft).length > 0;
}

/**
 * The routine moved to another folder (null: none), at the end of it; back
 * in the folder it was stored in, at its stored place.
 */
export function moveRoutineDraft(
  d: RoutineDraft,
  folderId: string | null,
  where: { folders: readonly RoutineFolderRow[]; routines: readonly RoutineRow[]; stored: RoutineRow | null },
): RoutineDraft {
  if (folderId === d.routine.folder_id) return d;
  const position =
    where.stored && where.stored.folder_id === folderId
      ? where.stored.position
      : nextRoutinePosition(
          where.folders,
          where.routines.filter((r) => r.id !== d.routine.id),
          folderId,
        );
  return { ...d, routine: { ...d.routine, folder_id: folderId, position } };
}

/** Deleting a routine: its sets, exercises and itself. Workouts done from it keep its id. */
export function deleteRoutineWrites(d: RoutineDraft): LocalWrite[] {
  return [
    ...d.sets.map((s): LocalWrite => ({ table: 'fit_routine_sets', op: 'delete', id: s.id })),
    ...d.exercises.map((e): LocalWrite => ({ table: 'fit_routine_exercises', op: 'delete', id: e.id })),
    { table: 'fit_routines', op: 'delete', id: d.routine.id },
  ];
}

// ── Save as routine ──

/**
 * A routine from a finished workout: its exercises in order (the one done,
 * with the planned one as a backup when it was swapped), supersets, notes,
 * and each set's type, reps (as the range), weight, time and distance. Cut to
 * the routine limits.
 */
export function routineFromWorkout(
  s: Session,
  o: { id: string; position: number; folderId?: string | null; title?: string },
  uuid: Uuid,
): RoutineDraft {
  const draft = newRoutine(o.id, {
    title: o.title ?? s.workout.title,
    folderId: o.folderId ?? null,
    position: o.position,
  });
  const groups = new Map<number, number>();
  const exercises = exercisesOf(s).slice(0, MAX_EXERCISES);
  exercises.forEach((we, i) => {
    let group: number | null = null;
    if (we.superset_group !== null) {
      if (!groups.has(we.superset_group)) groups.set(we.superset_group, groups.size);
      group = groups.get(we.superset_group)!;
    }
    const re: RoutineExerciseRow = {
      id: uuid(),
      routine_id: o.id,
      exercise_id: we.exercise_id,
      alternates: we.substituted_for && we.substituted_for !== we.exercise_id ? [we.substituted_for] : [],
      position: i,
      superset_group: group,
      rest_seconds: null,
      notes: we.notes,
      progression: null,
    };
    draft.exercises.push(re);
    setsOf(s, we.id)
      .slice(0, MAX_SETS)
      .forEach((ws, j) =>
        draft.sets.push({
          ...emptyRoutineSet(uuid(), re.id, j, ws.type),
          reps_min: ws.reps,
          reps_max: ws.reps,
          weight_kg: ws.weight_kg,
          duration_s: ws.duration_s,
          distance_m: ws.distance_m,
        }),
      );
  });
  // A superset cut short by the limit, or of one exercise, is none.
  return { ...draft, exercises: dissolveLoneGroups(draft.exercises) };
}
