import type {
  CatalogExercise,
  DistanceUnit,
  ExerciseType,
  FitnessRow,
  RoundingStep,
  WarmupStep,
  WeightUnit,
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
  step: RoundingStep;
  defaultRestSeconds: number;
  warmupScheme: WarmupStep[] | null;
}

export const DEFAULT_REST_SECONDS = 90;

export const DEFAULT_PREFS: Prefs = {
  unit: 'kg',
  distance: 'km',
  step: { step: 2.5, stepUnit: 'kg' },
  defaultRestSeconds: DEFAULT_REST_SECONDS,
  warmupScheme: null,
};

export function prefsFrom(row: SettingsRow | undefined | null): Prefs {
  if (!row) return DEFAULT_PREFS;
  return {
    unit: row.unit_weight,
    distance: row.unit_distance,
    step: { step: row.weight_step, stepUnit: row.weight_step_unit },
    defaultRestSeconds: row.default_rest_seconds ?? DEFAULT_REST_SECONDS,
    warmupScheme: row.warmup_scheme,
  };
}

/** Ids and time, injected so the logic stays testable. */
export interface OpContext {
  uuid: () => string;
  /** Device clock, ms. */
  now: () => number;
}
