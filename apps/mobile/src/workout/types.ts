import {
  type CatalogExercise,
  type DistanceUnit,
  type ExerciseType,
  type FitnessRow,
  type Gym,
  type RoundingStep,
  type WarmupStep,
  type WeightUnit,
  gymOf,
} from '@macrotracker/shared';

/*
 * The live workout's vocabulary. A session is nothing but synced rows in the
 * local database (fit_workouts with `ended_at` null, its exercises and sets):
 * every change is written through the M1 store at once, so killing the app
 * loses nothing and the outbox syncs it when a connection returns.
 */

export type WorkoutRow = FitnessRow<'fit_workouts'>;
export type WorkoutExerciseRow = FitnessRow<'fit_workout_exercises'>;
export type WorkoutSetRow = FitnessRow<'fit_workout_sets'>;
export type ExerciseRow = FitnessRow<'fit_exercises'>;
export type RoutineRow = FitnessRow<'fit_routines'>;
export type RoutineExerciseRow = FitnessRow<'fit_routine_exercises'>;
export type RoutineSetRow = FitnessRow<'fit_routine_sets'>;
export type SettingsRow = FitnessRow<'fit_settings'>;
export type RoutineFolderRow = FitnessRow<'fit_routine_folders'>;
export type ScheduleRow = FitnessRow<'fit_schedule'>;
export type ScheduleMoveRow = FitnessRow<'fit_schedule_moves'>;
export type BodyMeasurementRow = FitnessRow<'fit_body_measurements'>;
export type ProgressPhotoRow = FitnessRow<'fit_progress_photos'>;
export type GymRow = FitnessRow<'fit_gyms'>;
export type LengthUnit = SettingsRow['unit_length'];

/** One live (or just loaded) workout: its row, exercises and sets, flat. */
export interface Session {
  workout: WorkoutRow;
  exercises: WorkoutExerciseRow[];
  sets: WorkoutSetRow[];
}

/** A catalog exercise as cached on the phone (without its how-to text). */
export type CachedCatalogExercise = Omit<CatalogExercise, 'instructions'>;

/** An exercise the user can add: a catalog one (with their override, if any) or a custom one. */
export interface LibraryExercise {
  id: string;
  title: string;
  type: ExerciseType;
  equipment: ExerciseRow['equipment'];
  primary_muscle: ExerciseRow['primary_muscle'];
  secondary_muscles: ExerciseRow['secondary_muscles'];
  aliases: string[];
  pinned_note: string | null;
  warmup_scheme: WarmupStep[] | null;
  /** The account's own row (a custom exercise, or its override of a catalog one). */
  own: ExerciseRow | null;
  /** The catalog exercise, for catalog ones. */
  catalog: CachedCatalogExercise | null;
}

/** What the user set in fit_settings, with the defaults where there's no row yet. */
export interface Prefs {
  unit: WeightUnit;
  /** Cardio distances: km or mi. */
  distance: DistanceUnit;
  /** Body measurements: cm or in. */
  length: LengthUnit;
  step: RoundingStep;
  defaultRestSeconds: number;
  warmupScheme: WarmupStep[] | null;
  /** Areas switched on or off (`cardio`, `body`, `photos`, `progression`); a missing one is on. */
  modules: Record<string, boolean>;
  /** The body-weight goal range, kg. */
  goalWeightKg: { min: number | null; max: number | null };
  /** The active gym (settings `active_gym_id`): targets, warm-ups and plate lines use what it can load. */
  gymId: string | null;
  gym: Gym | null;
}

export const DEFAULT_REST_SECONDS = 90;

export const DEFAULT_PREFS: Prefs = {
  unit: 'kg',
  distance: 'km',
  length: 'cm',
  step: { step: 2.5, stepUnit: 'kg' },
  defaultRestSeconds: DEFAULT_REST_SECONDS,
  warmupScheme: null,
  modules: {},
  goalWeightKg: { min: null, max: null },
  gymId: null,
  gym: null,
};

/** The settings as Prefs; `gyms` are the local gym rows, for the active one. */
export function prefsFrom(row: SettingsRow | undefined | null, gyms: readonly GymRow[] = []): Prefs {
  if (!row) return DEFAULT_PREFS;
  const gym = row.active_gym_id ? gyms.find((g) => g.id === row.active_gym_id) : undefined;
  return {
    unit: row.unit_weight,
    distance: row.unit_distance,
    length: row.unit_length,
    step: { step: row.weight_step, stepUnit: row.weight_step_unit },
    defaultRestSeconds: row.default_rest_seconds ?? DEFAULT_REST_SECONDS,
    warmupScheme: row.warmup_scheme,
    modules: row.modules,
    goalWeightKg: { min: row.goal_weight_min_kg, max: row.goal_weight_max_kg },
    gymId: gym?.id ?? null,
    gym: gym ? gymOf(gym) : null,
  };
}

/** Whether a module is on (modules are on unless switched off). */
export const moduleOn = (prefs: Pick<Prefs, 'modules'>, name: string) => prefs.modules[name] !== false;

/** The cardio exercise type (distance and time), hidden from the pickers with the cardio module off. */
export const CARDIO_TYPE: ExerciseType = 'distance_duration';

/** The library the pickers offer: without cardio exercises while the cardio module is off. */
export function pickable(
  library: ReadonlyMap<string, LibraryExercise>,
  prefs: Pick<Prefs, 'modules'>,
): ReadonlyMap<string, LibraryExercise> {
  if (moduleOn(prefs, 'cardio')) return library;
  return new Map([...library].filter(([, e]) => e.type !== CARDIO_TYPE));
}

/** Ids and time, injected so the logic stays testable. */
export interface OpContext {
  uuid: () => string;
  /** Device clock, ms. */
  now: () => number;
}
