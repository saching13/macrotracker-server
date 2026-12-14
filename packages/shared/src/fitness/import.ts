import { z } from 'zod';
import { fitnessRowId } from '../sync/fitness-rows.js';
import { EQUIPMENT, EXERCISE_TYPES } from './enums.js';

/**
 * `/fitness/v1/import/*`: one-time migrations from Hevy (its API, or its CSV
 * export), Strong and FitNotes (CSV exports).
 *
 * An import is a staged job. Starting one reads the source and returns a
 * preview: counts, and each exercise with the library exercise it matched
 * (or none). The person maps the unmatched ones to a library exercise or
 * keeps them as new custom exercises (the default), then commits. Only the
 * commit writes data. Ids are derived from the source's own ids (UUIDv5), so
 * importing the same history again updates what the last import wrote and
 * never duplicates it.
 */

export const IMPORT_SOURCES = ['hevy', 'hevy_csv', 'strong', 'fitnotes'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/**
 * `fetching` (reading the Hevy API) → `ready` (preview to review) →
 * `committing` → `committed`. `failed` carries `error`; a failed commit can
 * be committed again (it's idempotent).
 */
export const IMPORT_STATUSES = ['fetching', 'ready', 'committing', 'committed', 'failed'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

const ianaZone = z
  .string()
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'not an IANA timezone');

const importOptions = {
  /**
   * The zone the workouts were logged in: it turns Hevy's UTC times into
   * local dates, and the CSVs' local times into instants. Defaults to the
   * server's DEFAULT_TIMEZONE.
   */
  timezone: ianaZone.optional(),
};

/** `POST import/hevy`. The key is used for this import only and never stored. */
export const hevyImportBody = z
  .object({
    /** Hevy Pro's API key (Settings → Developer). */
    api_key: z.string().min(1).max(200),
    ...importOptions,
  })
  .meta({ id: 'FitHevyImport' });
export type HevyImportBody = z.infer<typeof hevyImportBody>;

/** `POST import/{hevy-csv,strong,fitnotes}`: the export file's text. */
export const csvImportBody = z
  .object({
    csv: z.string().min(1),
    ...importOptions,
    /**
     * Strong writes weights in the app's unit without saying which (unless
     * the file has a `Weight Unit` column). Default `kg`.
     */
    weight_unit: z.enum(['kg', 'lb']).optional(),
    /** Likewise for Strong's distances (unless `Distance Unit` says). Default `km`. */
    distance_unit: z.enum(['km', 'mi', 'm']).optional(),
  })
  .meta({ id: 'FitCsvImport' });
export type CsvImportBody = z.infer<typeof csvImportBody>;

export const importJobParam = z.object({ job: z.uuid() });

/** How one import exercise maps: a library exercise id, or null to keep it as a new custom exercise. */
export const importMapping = z.object({
  key: z.string().min(1).max(300),
  exercise_id: fitnessRowId.nullable(),
});

export const importMappingsBody = z
  .object({ mappings: z.array(importMapping).max(5000) })
  .meta({ id: 'FitImportMappings' });
export type ImportMappingsBody = z.infer<typeof importMappingsBody>;

/** Commit may carry last-minute mappings too. */
export const importCommitBody = z
  .object({ mappings: z.array(importMapping).max(5000).optional() })
  .meta({ id: 'FitImportCommit' });
export type ImportCommitBody = z.infer<typeof importCommitBody>;

/** How an import exercise found its library exercise. */
export const MATCH_KINDS = [
  /** An exercise an earlier import (or our own export) made: same id. */
  'id',
  /** The title or an alias, the same once case, punctuation, word order and plurals are ignored. */
  'title',
  /** The same apart from filler words ("press") or abbreviations ("DB" → dumbbell). */
  'loose',
  /** The person's mapping. */
  'mapping',
] as const;

export const importExercise = z
  .object({
    /** The import's own key for it; mappings refer to it. */
    key: z.string(),
    title: z.string(),
    /** Hevy's, or guessed from the sets and the title (the CSVs don't say); a new custom exercise gets these. */
    type: z.enum(EXERCISE_TYPES).nullable(),
    equipment: z.enum(EQUIPMENT).nullable(),
    /** Workout exercises and routine exercises that use it. */
    uses: z.number().int(),
    /** Where it goes: a library exercise, or null for a new custom exercise. */
    exercise_id: z.string().nullable(),
    exercise_title: z.string().nullable(),
    matched_by: z.enum(MATCH_KINDS).nullable(),
  })
  .meta({ id: 'FitImportExercise' });
export type ImportExercise = z.infer<typeof importExercise>;

const importCounts = z.object({
  exercises: z.number().int(),
  routine_folders: z.number().int(),
  routines: z.number().int(),
  workouts: z.number().int(),
  sets: z.number().int(),
  body_measurements: z.number().int(),
  /** Body weights, which go to the macro weights (one source of truth). */
  weights: z.number().int(),
});
export type ImportCounts = z.infer<typeof importCounts>;

export const importJob = z
  .object({
    id: z.uuid(),
    source: z.enum(IMPORT_SOURCES),
    status: z.enum(IMPORT_STATUSES),
    created_at: z.string(),
    expires_at: z.string(),
    committed_at: z.string().nullable(),
    /** Null while fetching. */
    preview: z
      .object({
        counts: importCounts,
        matched: z.number().int(),
        unmatched: z.number().int(),
        exercises: z.array(importExercise),
        /**
         * Rows that couldn't be read (a bad date, say), or that a table
         * wouldn't take and the commit will leave out, with why; at most 50.
         */
        warnings: z.array(z.string()),
      })
      .nullable(),
    /** Fetching: the Hevy list being read (`step`) and its pages read of its pages. Committing: batches written of the batches, and the next batch's kind. */
    progress: z.object({ done: z.number().int(), total: z.number().int(), step: z.string() }).nullable(),
    /** After a commit: what was written, and what was left alone because the account already had it. */
    result: z
      .object({
        written: importCounts,
        /**
         * Kept as they were: body measurements and weights on dates the
         * account already has its own for.
         */
        kept: z.object({ body_measurements: z.number().int(), weights: z.number().int() }),
        /**
         * Custom exercises an earlier import made that this commit mapped
         * elsewhere and nothing uses any more: archived, so the next import
         * doesn't match them by id.
         */
        archived_exercises: z.number().int(),
        /** Rows the commit left out because their table wouldn't take them, with why; at most 200. */
        warnings: z.array(z.string()),
        /** How many more were left out than `warnings` lists. */
        more_warnings: z.number().int(),
      })
      .nullable(),
    error: z.object({ code: z.string(), message: z.string() }).nullable(),
  })
  .meta({ id: 'FitImportJob' });
export type ImportJob = z.infer<typeof importJob>;

// ── Export ──

export const EXPORT_FORMATS = ['json', 'csv'] as const;

export const exportQuery = z.object({
  format: z.enum(EXPORT_FORMATS).default('json'),
  /** CSV only: `workouts` (one row per set) or `body` (one row per date). */
  dataset: z.enum(['workouts', 'body']).default('workouts'),
});

/**
 * The workouts CSV: one row per set, in Hevy's export columns (weights in
 * kg, distances in km, times ISO-8601 with an offset), then our own
 * columns. The ids make a re-import of the file (as `hevy-csv`) update the
 * same rows instead of adding new ones.
 */
export const WORKOUT_CSV_COLUMNS = [
  'title',
  'start_time',
  'end_time',
  'description',
  'exercise_title',
  'superset_id',
  'exercise_notes',
  'set_index',
  'set_type',
  'weight_kg',
  'reps',
  'distance_km',
  'duration_seconds',
  'rpe',
  'rir',
  'custom_metric',
  'local_date',
  'routine_id',
  'workout_id',
  'workout_exercise_id',
  'exercise_id',
  'set_id',
] as const;

/** The body CSV: one row per date with a measurement or a weigh-in. */
export const BODY_CSV_COLUMNS = [
  'date',
  'weight_kg',
  'bf_percent',
  'lean_mass_kg',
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
