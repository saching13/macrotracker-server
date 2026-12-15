import { z } from 'zod';
import {
  CIRCUMFERENCES,
  DISTANCE_UNITS,
  EQUIPMENT,
  EXERCISE_SOURCES,
  EXERCISE_TYPES,
  INCREMENT_UNITS,
  LENGTH_UNITS,
  MUSCLE_GROUPS,
  PHOTO_CONTENT_TYPES,
  PHOTO_POSES,
  PROGRESSION_RULES,
  RIR_MAX,
  RPE_VALUES,
  SCHEDULE_MODES,
  SET_TYPES,
  WEEK_STARTS,
  WEIGHT_UNITS,
} from '../fitness/enums.js';
import { defineSyncDomain } from './domain.js';

/**
 * The fitness app's synced rows (`fit_*` tables), exactly as they travel.
 * The mobile app's SQLite tables (Drizzle on expo-sqlite) mirror these column
 * for column and are generated from the same schemas.
 *
 * Unlike the macro rows (which are the Dart app's raw SQLite values), these
 * are the Drizzle row objects: booleans are `true`/`false`, lists are JSON
 * arrays and structured columns are JSON objects (Postgres stores them as
 * boolean, text[] and jsonb). Timestamps are ISO-8601 text with an offset,
 * kept verbatim; local dates are `YYYY-MM-DD`.
 *
 * Everything is metric: weight_kg, distance_m, duration_s, *_cm. Weights are
 * totals as entered (no per-hand doubling).
 *
 * A column added after the baseline must be `.optional()` here, so an older
 * app that doesn't know it leaves it out and the server keeps the stored
 * value instead of wiping it. Bump FITNESS_SYNC_SCHEMA when the mobile app's
 * local schema version changes.
 */

/** The mobile app's local schema versions whose rows this server understands. */
export const FITNESS_SYNC_SCHEMA = { min: 1, max: 2 } as const;

/** A fitness row id: client-made (UUIDs), or a catalog id for catalog exercises. */
export const fitnessRowId = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/, 'not a valid row id');
const id = fitnessRowId;
const text = (max = 200) => z.string().max(max);
const title = z.string().min(1).max(200);
const notes = text(4000).nullable();
const num = z.number().finite();
const qty = num.min(0);
const position = z.number().int().min(0);
const localDate = z.iso.date();
const stamp = z.iso.datetime({ offset: true });
const ids = (max: number) => z.array(id).max(max);

const exerciseType = z.enum(EXERCISE_TYPES);
const equipment = z.enum(EQUIPMENT);
const muscle = z.enum(MUSCLE_GROUPS);
const setType = z.enum(SET_TYPES);
const rpe = z
  .number()
  .refine((v) => (RPE_VALUES as readonly number[]).includes(v), 'RPE is 6 to 10 in half steps');
const rir = z.number().int().min(0).max(RIR_MAX);
const reps = z.number().int().min(0).max(10_000);
const supersetGroup = z.number().int().min(0).max(1000);
const restSeconds = z
  .number()
  .int()
  .min(0)
  .max(24 * 60 * 60);

/** One warm-up step: a share of the first working set's weight; `percent: null` is the empty bar. */
export const warmupStep = z.object({
  percent: z.number().min(0).max(100).nullable(),
  reps: z.number().int().min(1).max(100),
});
export const warmupScheme = z.array(warmupStep).max(10);
export type WarmupStep = z.infer<typeof warmupStep>;

/** How a routine exercise progresses (the engine is `fitness/progression.ts`, F5). */
export const progression = z.object({
  rule: z.enum(PROGRESSION_RULES),
  increment: z.number().positive().max(1000),
  increment_unit: z.enum(INCREMENT_UNITS),
  /** Misses in a row before a deload. */
  stall_limit: z.number().int().min(1).max(20),
  deload_percent: z.number().min(0).max(50),
});
export type Progression = z.infer<typeof progression>;

const fitExercises = z.object({
  id,
  title,
  type: exerciseType,
  equipment,
  primary_muscle: muscle,
  secondary_muscles: z.array(muscle).max(MUSCLE_GROUPS.length),
  aliases: z.array(text(200)).max(50),
  notes,
  /** Shown on the exercise every session, e.g. "seat at 4". */
  pinned_note: text(500).nullable(),
  /** Overrides the default warm-up scheme. */
  warmup_scheme: warmupScheme.nullable(),
  source: z.enum(EXERCISE_SOURCES),
  /** The catalog exercise this one is based on or overrides. */
  catalog_id: id.nullable(),
  archived: z.boolean(),
});

const fitRoutineFolders = z.object({ id, title, position });

const fitRoutines = z.object({
  id,
  folder_id: id.nullable(),
  title,
  notes,
  position,
});

const fitRoutineExercises = z.object({
  id,
  routine_id: id,
  exercise_id: id,
  /** Backup exercises, swapped in when the planned one isn't available. */
  alternates: ids(20),
  position,
  superset_group: supersetGroup.nullable(),
  rest_seconds: restSeconds.nullable(),
  notes,
  progression: progression.nullable(),
});

const fitRoutineSets = z.object({
  id,
  routine_exercise_id: id,
  position,
  type: setType,
  reps_min: reps.nullable(),
  reps_max: reps.nullable(),
  weight_kg: qty.nullable(),
  duration_s: qty.nullable(),
  distance_m: qty.nullable(),
  rpe_target: rpe.nullable(),
  rir_target: rir.nullable(),
});

const fitWorkouts = z.object({
  id,
  routine_id: id.nullable(),
  /** Which schedule slot this session filled, if any. */
  schedule_slot: text(64).nullable(),
  title,
  notes,
  /** UTC instants, for duration and recovery. */
  started_at: stamp,
  /** Null while the session is live. */
  ended_at: stamp.nullable(),
  /** The user's local day when it started: every day/week/month bucket uses this. */
  local_date: localDate,
  /** The gym it was done at (fit_gyms), when known. Added in schema 2. */
  gym_id: id.nullable().optional(),
});

const fitWorkoutExercises = z.object({
  id,
  workout_id: id,
  exercise_id: id,
  /** A snapshot of the title when logged, like diary macros. */
  exercise_title: title,
  /** The planned exercise, when a backup was done instead. */
  substituted_for: id.nullable(),
  position,
  superset_group: supersetGroup.nullable(),
  notes,
});

const fitWorkoutSets = z.object({
  id,
  workout_exercise_id: id,
  position,
  type: setType,
  /** The total as entered; for assisted exercises, the assistance. */
  weight_kg: qty.nullable(),
  reps: reps.nullable(),
  duration_s: qty.nullable(),
  distance_m: qty.nullable(),
  rpe: rpe.nullable(),
  rir: rir.nullable(),
  custom_metric: num.nullable(),
  completed_at: stamp.nullable(),
  target_weight_kg: qty.nullable(),
  target_reps: reps.nullable(),
  /** Why the progression engine picked the target. */
  target_reason: text(500).nullable(),
});

const cm = qty.max(1000).nullable();
const fitBodyMeasurements = z.object({
  id,
  date: localDate,
  bf_percent: z.number().min(0).max(100).nullable(),
  lean_mass_kg: qty.max(1000).nullable(),
  ...(Object.fromEntries(CIRCUMFERENCES.map((c) => [c, cm])) as Record<
    (typeof CIRCUMFERENCES)[number],
    typeof cm
  >),
});

/** The row only; the image goes through its own upload endpoint (F6b). */
const fitProgressPhotos = z.object({
  id,
  date: localDate,
  pose: z.enum(PHOTO_POSES),
  blob_sha256: z.string().regex(/^[0-9a-f]{64}$/, 'not a sha256'),
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  content_type: z.enum(PHOTO_CONTENT_TYPES),
  note: text(1000).nullable(),
});

/**
 * One schedule slot. Weekly: `slot` is the ISO weekday (1 = Monday … 7).
 * Rotation: `slot` is the order (0, 1, …). A null routine is a rest day.
 */
export const scheduleSlot = z.object({
  slot: z.number().int().min(0).max(63),
  routine_id: id.nullable(),
});
export type ScheduleSlot = z.infer<typeof scheduleSlot>;

const fitSchedule = z.object({
  id,
  mode: z.enum(SCHEDULE_MODES),
  week_start: z.enum(WEEK_STARTS),
  slots: z
    .array(scheduleSlot)
    .max(64)
    .refine((xs) => new Set(xs.map((x) => x.slot)).size === xs.length, 'slots repeat'),
  active: z.boolean(),
});

/** Moves one session to another day without changing the plan. */
const fitScheduleMoves = z.object({
  id,
  from_date: localDate,
  to_date: localDate,
});

/** Areas of the app a user can switch off (`cardio`, `body`, `photos`, `progression`, …). */
export const fitnessModules = z
  .record(z.string().regex(/^[a-z_]{1,32}$/), z.boolean())
  .refine((m) => Object.keys(m).length <= 32, 'too many modules');

const fitSettings = z.object({
  /** One row per account. */
  id: z.literal('me'),
  modules: fitnessModules,
  unit_weight: z.enum(WEIGHT_UNITS),
  unit_distance: z.enum(DISTANCE_UNITS),
  unit_length: z.enum(LENGTH_UNITS),
  /** Targets round to this, in `weight_step_unit` (2.5 kg, 5 lb). */
  weight_step: z.number().positive().max(100),
  weight_step_unit: z.enum(WEIGHT_UNITS),
  /** Null: the built-in default (bar × 10, 40% × 5, 60% × 3, 80% × 2). */
  warmup_scheme: warmupScheme.nullable(),
  goal_weight_min_kg: qty.max(1000).nullable(),
  goal_weight_max_kg: qty.max(1000).nullable(),
  default_rest_seconds: restSeconds.nullable(),
  /** The gym targets are rounded for (fit_gyms); null: the rounding step. Added in schema 2. */
  active_gym_id: id.nullable().optional(),
});

/*
 * Gyms (F7): what each gym can load, for plate math (`fitness/plates.ts`).
 * Equipment weights are in the gym's `unit` (plates carry their own, since a
 * lb gym may have kg change plates), not converted to kg: plate math works in
 * the gym's unit, and a 45 lb plate must stay exactly 45.
 */
const gymWeight = z.number().positive().max(1000);
/** A run of weights: `min`, `min + step`, … up to `max`. One weight is `min = max`. */
export const gymRange = z
  .object({ min: gymWeight, max: gymWeight, step: z.number().positive().max(100) })
  .refine((r) => r.min <= r.max, 'min is more than max')
  .refine((r) => (r.max - r.min) / r.step <= 500, 'more than 500 weights in a range');
export type GymRange = z.infer<typeof gymRange>;

export const gymBar = z.object({
  name: z.string().min(1).max(100),
  /** The empty bar (or sled, or carriage), in the gym's unit; 0 for none. */
  weight: z.number().min(0).max(1000),
  /** Exercises loaded on this bar (a trap bar, an EZ bar, a leg press sled); others use the first bar. */
  exercise_ids: ids(100),
});
export type GymBar = z.infer<typeof gymBar>;

export const gymPlate = z.object({
  weight: z.number().positive().max(100),
  unit: z.enum(WEIGHT_UNITS),
  /**
   * Plates of this weight in the gym; they load in pairs, so an odd one out is never used.
   * Plate math uses at most 20 pairs of one weight a side (MAX_PAIRS in fitness/plates.ts).
   */
  count: z.number().int().min(1).max(100),
});
export type GymPlate = z.infer<typeof gymPlate>;

export const gymMachine = z.object({
  /** Stable within the gym (client-made). */
  id,
  name: z.string().min(1).max(100),
  /** The stack's pin weights, when they're irregular. */
  stack: z.array(gymWeight).max(200),
  /** A regular stack: `min`, `min + step`, … `max`. */
  range: gymRange.nullable(),
  /** Small weights that add to any pin (each used at most once), e.g. a 2.5 lb magnet. */
  add_ons: z.array(gymWeight).max(8),
  /** Exercises done on this machine. */
  exercise_ids: ids(100),
});
export type GymMachine = z.infer<typeof gymMachine>;

const fitGyms = z.object({
  id,
  name: title,
  /** The unit the gym's equipment is labeled in. */
  unit: z.enum(WEIGHT_UNITS),
  /** Barbells; the first is the default bar. */
  bars: z.array(gymBar).max(20),
  /** Plate weights (a mixed kg and lb gym has about 20). */
  plates: z.array(gymPlate).max(24),
  /** Dumbbells, as runs (5–50 by 2.5) or single weights (`min = max`). Per dumbbell, as entered. */
  dumbbells: z.array(gymRange).max(30),
  kettlebells: z.array(gymWeight).max(50),
  machines: z.array(gymMachine).max(100),
  notes,
});

export const fitnessRowSchemas = {
  fit_exercises: fitExercises,
  fit_routine_folders: fitRoutineFolders,
  fit_routines: fitRoutines,
  fit_routine_exercises: fitRoutineExercises,
  fit_routine_sets: fitRoutineSets,
  fit_workouts: fitWorkouts,
  fit_workout_exercises: fitWorkoutExercises,
  fit_workout_sets: fitWorkoutSets,
  fit_body_measurements: fitBodyMeasurements,
  fit_progress_photos: fitProgressPhotos,
  fit_schedule: fitSchedule,
  fit_schedule_moves: fitScheduleMoves,
  fit_settings: fitSettings,
  fit_gyms: fitGyms,
} as const;

export type FitnessTable = keyof typeof fitnessRowSchemas;
export const FITNESS_TABLES = Object.keys(fitnessRowSchemas) as FitnessTable[];
export type FitnessRow<T extends FitnessTable = FitnessTable> = z.infer<(typeof fitnessRowSchemas)[T]>;

/** The fitness app's sync domain, served at `/fitness/v1/sync/*`. */
export const FITNESS_SYNC = defineSyncDomain<FitnessTable>({
  name: 'fitness',
  tag: 'fitness sync',
  idPrefix: 'Fitness',
  schema: FITNESS_SYNC_SCHEMA,
  rows: fitnessRowSchemas,
});
