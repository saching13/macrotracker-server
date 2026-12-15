import { z } from 'zod';
import { fitnessRowId, fitnessRowSchemas } from '../sync/fitness-rows.js';
import { CIRCUMFERENCES, EQUIPMENT, EXERCISE_SOURCES, EXERCISE_TYPES, MUSCLE_GROUPS } from './enums.js';
import { exerciseMedia } from './media.js';
import { workoutPr } from './stats-api.js';

/**
 * `/fitness/v1` REST: exercises, routines, workouts and body measurements,
 * for the web app, the mobile app's online paths and (F5) MCP. Field names
 * are the synced rows' columns; everything is metric and weights are totals
 * as entered.
 *
 * Ids are made by the client (UUIDs), so a retried create is an upsert,
 * never a duplicate: re-sending a POST with the same id replaces what that
 * id holds. Nested ids may be left out; the server then makes them, and a
 * re-send without them replaces the old children instead of adding to them.
 */

const rows = fitnessRowSchemas;
const localDate = z.iso.date();

export const fitnessIdParam = z.object({ id: fitnessRowId });
export const fitnessDateParam = z.object({ date: localDate });

/** Ids repeat within one body: every nested row needs its own. */
/**
 * Bounds on one request's nested rows: plenty for a real session or plan, and
 * a cap on what one write holds the account's sync lock for (a whole body is
 * written in one transaction). Bulk history comes in through sync or an import.
 */
export const MAX_NESTED_EXERCISES = 30;
export const MAX_NESTED_SETS = 20;

const uniqueIds = (ids: (string | undefined)[]) => {
  const given = ids.filter((x): x is string => x !== undefined);
  return new Set(given).size === given.length;
};

// ── Exercises ──

/** A catalog exercise, a custom one, or a catalog exercise with the account's override applied. */
export const fitExercise = z
  .object({
    id: z.string(),
    title: z.string(),
    type: z.enum(EXERCISE_TYPES),
    equipment: z.enum(EQUIPMENT),
    primary_muscle: z.enum(MUSCLE_GROUPS),
    secondary_muscles: z.array(z.enum(MUSCLE_GROUPS)),
    /** For an override, the catalog's aliases followed by the account's own. */
    aliases: z.array(z.string()),
    notes: z.string().nullable(),
    pinned_note: z.string().nullable(),
    warmup_scheme: rows.fit_exercises.shape.warmup_scheme,
    /** `catalog` for catalog exercises (overridden or not); otherwise where the custom one came from. */
    source: z.enum(['catalog', ...EXERCISE_SOURCES]),
    /** True for the account's own exercises; false for catalog ones. */
    is_custom: z.boolean(),
    /** The catalog exercise: its own id for catalog ones, the one it's based on for custom ones. */
    catalog_id: z.string().nullable(),
    /** Hidden from the library; history keeps it. */
    archived: z.boolean(),
    /** The catalog's how-to (empty for custom exercises). */
    instructions: z.array(z.string()),
    /** The catalog's pictures of it (see CatalogExercise); empty for custom exercises, for now. */
    media: z.array(exerciseMedia),
  })
  .meta({ id: 'FitExercise' });
export type FitExercise = z.infer<typeof fitExercise>;

const boolQuery = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

export const exerciseQuery = z.object({
  /** Every word must appear in the title or one of the aliases (case and punctuation ignored). */
  q: z.string().max(200).optional(),
  /** Primary muscle. */
  muscle: z.enum(MUSCLE_GROUPS).optional(),
  equipment: z.enum(EQUIPMENT).optional(),
  type: z.enum(EXERCISE_TYPES).optional(),
  /** Only custom (`true`) or only catalog (`false`) exercises. */
  custom: boolQuery,
  /** Include archived exercises. */
  archived: boolQuery,
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});
export type ExerciseQuery = z.infer<typeof exerciseQuery>;

export const exerciseList = z.object({ exercises: z.array(fitExercise) }).meta({ id: 'FitExerciseList' });

const exerciseFields = rows.fit_exercises.pick({
  title: true,
  type: true,
  equipment: true,
  primary_muscle: true,
  secondary_muscles: true,
  aliases: true,
  notes: true,
  pinned_note: true,
  warmup_scheme: true,
  catalog_id: true,
});

export const createExerciseBody = exerciseFields
  .partial({
    secondary_muscles: true,
    aliases: true,
    notes: true,
    pinned_note: true,
    warmup_scheme: true,
    catalog_id: true,
  })
  .extend({
    /** Client-made; re-sending the same id replaces that exercise. Catalog ids can't be used. */
    id: z.uuid().optional(),
  })
  .meta({ id: 'CreateFitExercise' });
export type CreateExerciseBody = z.infer<typeof createExerciseBody>;

/**
 * For a catalog exercise this saves the account's override; the catalog itself never changes.
 * An override keeps only the account's own fields (notes, pinned_note, warmup_scheme, aliases,
 * archived); title, type, equipment and muscles always come from the catalog, so giving other
 * values for them is 422 `invalid_change`. An override's `aliases` are the account's own, served
 * after the catalog's: the catalog's are dropped from the list given, so the served list can be
 * sent back as it is. At most 50 of the account's own (422 `too_many_aliases`).
 */
export const updateExerciseBody = exerciseFields
  .extend({ archived: z.boolean(), aliases: z.array(rows.fit_exercises.shape.aliases.element).max(200) })
  .partial()
  .meta({ id: 'UpdateFitExercise' });
export type UpdateExerciseBody = z.infer<typeof updateExerciseBody>;

// ── Routine folders ──

export const routineFolder = rows.fit_routine_folders.meta({ id: 'FitRoutineFolder' });
export type RoutineFolder = z.infer<typeof routineFolder>;
export const routineFolderList = z
  .object({ folders: z.array(routineFolder) })
  .meta({ id: 'FitRoutineFolderList' });

export const createRoutineFolderBody = z
  .object({
    id: fitnessRowId.optional(),
    title: rows.fit_routine_folders.shape.title,
    position: rows.fit_routine_folders.shape.position.optional(),
  })
  .meta({ id: 'CreateFitRoutineFolder' });
export type CreateRoutineFolderBody = z.infer<typeof createRoutineFolderBody>;

export const updateRoutineFolderBody = createRoutineFolderBody
  .omit({ id: true })
  .partial()
  .meta({ id: 'UpdateFitRoutineFolder' });
export type UpdateRoutineFolderBody = z.infer<typeof updateRoutineFolderBody>;

// ── Routines ──

const routineSetFields = rows.fit_routine_sets.omit({ id: true, routine_exercise_id: true, position: true });
const repRange = (s: { reps_min?: number | null; reps_max?: number | null }) =>
  s.reps_min == null || s.reps_max == null || s.reps_min <= s.reps_max;

export const routineSet = rows.fit_routine_sets
  .omit({ routine_exercise_id: true })
  .meta({ id: 'FitRoutineSet' });
export const routineExercise = rows.fit_routine_exercises
  .omit({ routine_id: true })
  .extend({ sets: z.array(routineSet) })
  .meta({ id: 'FitRoutineExercise' });
export const routine = rows.fit_routines
  .extend({ exercises: z.array(routineExercise) })
  .meta({ id: 'FitRoutine' });
export type Routine = z.infer<typeof routine>;
export const routineList = z.object({ routines: z.array(routine) }).meta({ id: 'FitRoutineList' });

/** Positions come from the order in the arrays. */
const routineSetInput = routineSetFields
  .partial()
  .required({ type: true })
  .extend({ id: fitnessRowId.optional() })
  .refine(repRange, 'reps_min is more than reps_max');
const routineExerciseInput = rows.fit_routine_exercises
  .omit({ id: true, routine_id: true, position: true })
  .partial()
  .required({ exercise_id: true })
  .extend({
    id: fitnessRowId.optional(),
    sets: z.array(routineSetInput).max(MAX_NESTED_SETS).default([]),
  });

const routineContent = z.object({
  folder_id: rows.fit_routines.shape.folder_id.optional(),
  title: rows.fit_routines.shape.title,
  notes: rows.fit_routines.shape.notes.optional(),
  position: rows.fit_routines.shape.position.optional(),
  exercises: z.array(routineExerciseInput).max(MAX_NESTED_EXERCISES).default([]),
});
const routineIdsUnique = (b: z.infer<typeof routineContent>) =>
  uniqueIds(b.exercises.map((e) => e.id)) && uniqueIds(b.exercises.flatMap((e) => e.sets.map((s) => s.id)));

export const createRoutineBody = routineContent
  .extend({ id: fitnessRowId.optional() })
  .refine(routineIdsUnique, 'nested ids repeat')
  .meta({ id: 'CreateFitRoutine' });
export type CreateRoutineBody = z.infer<typeof createRoutineBody>;

/** Replaces the whole routine, its exercises and sets included. */
export const replaceRoutineBody = routineContent
  .refine(routineIdsUnique, 'nested ids repeat')
  .meta({ id: 'ReplaceFitRoutine' });
export type ReplaceRoutineBody = z.infer<typeof replaceRoutineBody>;

export const updateRoutineBody = routineContent
  .omit({ exercises: true })
  .partial()
  .meta({ id: 'UpdateFitRoutine' });
export type UpdateRoutineBody = z.infer<typeof updateRoutineBody>;

// ── Workouts ──

export const previousSet = z
  .object({
    weight_kg: z.number().nullable(),
    reps: z.number().nullable(),
    duration_s: z.number().nullable(),
    distance_m: z.number().nullable(),
  })
  .meta({ id: 'FitPreviousSet' });

export const workoutSet = rows.fit_workout_sets
  .omit({ workout_exercise_id: true })
  .extend({
    /** The same set from the last completed workout with this exercise (per set type); null for "–". */
    previous: previousSet.nullable(),
  })
  .meta({ id: 'FitWorkoutSet' });
export const workoutExercise = rows.fit_workout_exercises
  .omit({ workout_id: true })
  .extend({ sets: z.array(workoutSet) })
  .meta({ id: 'FitWorkoutExercise' });
export const workout = rows.fit_workouts
  .extend({
    /** Seconds from start to end; null while live. */
    duration_s: z.number().nullable(),
    /** Load × reps over working sets (body weight counted for bodyweight exercises). */
    volume_kg: z.number(),
    exercises: z.array(workoutExercise),
    /** The records this workout set against every earlier one (by start). Derived on every read, never stored. */
    prs: z.array(workoutPr),
  })
  .meta({ id: 'FitWorkout' });
export type Workout = z.infer<typeof workout>;

/** One row of the workout feed. */
export const workoutCard = rows.fit_workouts
  .omit({ notes: true, schedule_slot: true })
  .extend({
    duration_s: z.number().nullable(),
    exercise_count: z.number().int(),
    /** Every set, warm-ups included. */
    set_count: z.number().int(),
    /** Load × reps over working sets (body weight counted for bodyweight exercises). */
    volume_kg: z.number(),
    /** Records the workout set. */
    pr_count: z.number().int(),
  })
  .meta({ id: 'FitWorkoutCard' });
export type WorkoutCard = z.infer<typeof workoutCard>;

export const workoutFeed = z
  .object({
    workouts: z.array(workoutCard),
    /** Pass back as `?cursor=` for the next (older) page; null on the last page. */
    next_cursor: z.string().nullable(),
  })
  .meta({ id: 'FitWorkoutFeed' });
export type WorkoutFeed = z.infer<typeof workoutFeed>;

export const workoutQuery = z
  .object({
    /** Local dates, inclusive. */
    from: localDate.optional(),
    to: localDate.optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'from is after to');
export type WorkoutQuery = z.infer<typeof workoutQuery>;

const workoutSetInput = rows.fit_workout_sets
  .omit({ id: true, workout_exercise_id: true, position: true })
  .partial()
  .required({ type: true })
  .extend({ id: fitnessRowId.optional() });
const workoutExerciseInput = rows.fit_workout_exercises
  .omit({ id: true, workout_id: true, position: true, exercise_title: true })
  .partial()
  .required({ exercise_id: true })
  .extend({
    id: fitnessRowId.optional(),
    /** Snapshotted from the exercise when left out. */
    exercise_title: rows.fit_workout_exercises.shape.exercise_title.optional(),
    sets: z.array(workoutSetInput).max(MAX_NESTED_SETS).default([]),
  });
const workoutExercisesInput = z
  .array(workoutExerciseInput)
  .max(MAX_NESTED_EXERCISES)
  .refine(
    (xs) => uniqueIds(xs.map((e) => e.id)) && uniqueIds(xs.flatMap((e) => e.sets.map((s) => s.id))),
    'nested ids repeat',
  );

const endsAfterStart = (w: { started_at?: string; ended_at?: string | null }) =>
  !w.started_at || !w.ended_at || Date.parse(w.ended_at) >= Date.parse(w.started_at);

const workoutMeta = rows.fit_workouts.omit({ id: true }).partial({
  routine_id: true,
  schedule_slot: true,
  notes: true,
  ended_at: true,
});

/** A whole workout. Positions come from the order in the arrays. */
export const createWorkoutBody = workoutMeta
  .extend({
    /** Client-made; re-sending the same id replaces that workout, never duplicates it. */
    id: fitnessRowId.optional(),
    gym_id: rows.fit_workouts.shape.gym_id.describe(
      'The gym it was done at (plate lines use it). Left out: a replace keeps the workout’s own gym, a new live workout (no ended_at) is at the active gym, and one logged after the fact is at none. null clears it.',
    ),
    exercises: workoutExercisesInput.default([]),
  })
  .refine(endsAfterStart, 'ended_at is before started_at')
  .meta({ id: 'CreateFitWorkout' });
export type CreateWorkoutBody = z.infer<typeof createWorkoutBody>;

/** Replaces the workout's exercises and sets; the rest stays. */
export const replaceWorkoutExercisesBody = z
  .object({ exercises: workoutExercisesInput })
  .meta({ id: 'ReplaceFitWorkoutExercises' });
export type ReplaceWorkoutExercisesBody = z.infer<typeof replaceWorkoutExercisesBody>;

export const updateWorkoutBody = rows.fit_workouts
  .omit({ id: true })
  .partial()
  .refine(endsAfterStart, 'ended_at is before started_at')
  .meta({ id: 'UpdateFitWorkout' });
export type UpdateWorkoutBody = z.infer<typeof updateWorkoutBody>;

// ── Body measurements ──

/**
 * One measurement per date over REST. Sync can't promise that (two offline
 * phones may each add one), so readers take the most recently changed row
 * of a date, and a REST write to a date folds any others into it.
 */
export const bodyMeasurement = rows.fit_body_measurements.meta({ id: 'FitBodyMeasurement' });
export type BodyMeasurement = z.infer<typeof bodyMeasurement>;
export const bodyMeasurementList = z
  .object({ measurements: z.array(bodyMeasurement) })
  .meta({ id: 'FitBodyMeasurementList' });

const measurementValues = rows.fit_body_measurements.omit({ id: true, date: true });
/** Whether a measurement has any value (an empty one isn't kept: DELETE removes it). */
export const hasMeasurementValue = (b: Record<string, unknown>) =>
  ['bf_percent', 'lean_mass_kg', ...CIRCUMFERENCES].some((k) => b[k] != null);

export const bodyMeasurementQuery = z
  .object({ from: localDate.optional(), to: localDate.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'from is after to');

/** The day's measurement; values left out are cleared. */
export const putBodyMeasurementBody = measurementValues
  .partial()
  .extend({
    /** Used only when the date has no measurement yet; otherwise the existing one keeps its id. */
    id: fitnessRowId.optional(),
  })
  .refine(hasMeasurementValue, 'give at least one value')
  .meta({ id: 'PutFitBodyMeasurement' });
export type PutBodyMeasurementBody = z.infer<typeof putBodyMeasurementBody>;

/** Changes only the values given; null clears one. Clearing every value is 422 `no_values` (DELETE instead). */
export const updateBodyMeasurementBody = measurementValues.partial().meta({ id: 'UpdateFitBodyMeasurement' });
export type UpdateBodyMeasurementBody = z.infer<typeof updateBodyMeasurementBody>;
