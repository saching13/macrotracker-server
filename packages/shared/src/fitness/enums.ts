/**
 * Fitness vocabularies. The exercise type, equipment, muscle group and set
 * type values are Hevy's, so a Hevy import (and an export back) is lossless;
 * `rest_pause` is ours and exports to Hevy as `normal`.
 *
 * Pure data: shared by the server, the web app and the mobile app.
 */

/** How a set is measured (Hevy's `exercise_type`). */
export const EXERCISE_TYPES = [
  'weight_reps',
  'reps_only',
  'bodyweight_reps',
  'bodyweight_assisted_reps',
  'duration',
  'weight_duration',
  'distance_duration',
  'short_distance_weight',
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];

/** Hevy's `equipment_category`. */
export const EQUIPMENT = [
  'none',
  'barbell',
  'dumbbell',
  'kettlebell',
  'machine',
  'plate',
  'resistance_band',
  'suspension',
  'other',
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

/** Hevy's muscle groups (primary and secondary). */
export const MUSCLE_GROUPS = [
  'abdominals',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'quadriceps',
  'hamstrings',
  'calves',
  'glutes',
  'abductors',
  'adductors',
  'lats',
  'upper_back',
  'traps',
  'lower_back',
  'chest',
  'cardio',
  'neck',
  'full_body',
  'other',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** Hevy's set types plus `rest_pause`. Warm-ups never count toward volume or records. */
export const SET_TYPES = ['normal', 'warmup', 'dropset', 'failure', 'rest_pause'] as const;
export type SetType = (typeof SET_TYPES)[number];

/** RPE 6–10 in half steps. */
export const RPE_VALUES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10] as const;
export const isRpe = (v: number) => (RPE_VALUES as readonly number[]).includes(v);

/** Reps in reserve: 0 (failure) up to this. */
export const RIR_MAX = 10;

/** Where a user exercise came from. */
export const EXERCISE_SOURCES = ['custom', 'hevy', 'strong', 'fitnotes'] as const;
export type ExerciseSource = (typeof EXERCISE_SOURCES)[number];

export const PHOTO_POSES = ['front', 'side', 'back', 'other'] as const;
export type PhotoPose = (typeof PHOTO_POSES)[number];
/** Progress photo formats (checked by magic bytes on upload; see photo.ts). */
export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/webp'] as const;

export const SCHEDULE_MODES = ['weekly', 'rotation'] as const;
export const WEEK_STARTS = ['mon', 'sun'] as const;
export type WeekStart = (typeof WEEK_STARTS)[number];

/**
 * Display units. Storage is always metric (kg, m, cm). Mass units use the
 * names `units.ts` uses (`lb`, not `lbs`), so a stored unit passes straight
 * to its conversions.
 */
export const WEIGHT_UNITS = ['kg', 'lb'] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];
export const DISTANCE_UNITS = ['km', 'mi'] as const;
export type DistanceUnit = (typeof DISTANCE_UNITS)[number];
export const LENGTH_UNITS = ['cm', 'in'] as const;

/** Progression rules (see the plan's "Progression engine"; the engine itself lands in F5). */
export const PROGRESSION_RULES = ['linear', 'greyskull', 'double', 'triple', 'time'] as const;
export type ProgressionRule = (typeof PROGRESSION_RULES)[number];
/** A progression increment keeps its unit, so +5 lb stays +5 lb. `s` is for the `time` rule. */
export const INCREMENT_UNITS = ['kg', 'lb', 's'] as const;

/** The body circumferences in `fit_body_measurements`, in cm (Hevy's set). */
export const CIRCUMFERENCES = [
  'neck_cm',
  'shoulder_cm',
  'chest_cm',
  'left_bicep_cm',
  'right_bicep_cm',
  'left_forearm_cm',
  'right_forearm_cm',
  'abdomen_cm',
  'waist_cm',
  'hips_cm',
  'left_thigh_cm',
  'right_thigh_cm',
  'left_calf_cm',
  'right_calf_cm',
] as const;
export type Circumference = (typeof CIRCUMFERENCES)[number];
