import type { FitnessRow, FitnessTable } from '@macrotracker/shared';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/*
 * The phone's local database (expo-sqlite, Drizzle). The UI reads only these
 * tables; sync runs in the background (src/sync).
 *
 * The `fit_*` tables mirror the server's synced rows column for column
 * (packages/shared/src/sync/fitness-rows.ts): the property names are the wire
 * names, so a selected row *is* a wire row. Booleans are stored 0/1 and lists
 * and objects as JSON text; Drizzle converts both ways. Column types come from
 * the shared row schemas (`$type`), and `__tests__/sync/schema.test.ts`
 * checks the columns match them exactly.
 *
 * Only type imports from @macrotracker/shared here: drizzle-kit loads this
 * file in plain Node, where the shared package's TypeScript sources aren't
 * resolvable.
 *
 * A schema change is a migration: edit this file, then
 * `pnpm gen:migration --name …` in apps/mobile (in the node container), and
 * bump LOCAL_SCHEMA_VERSION
 * (src/sync/types.ts) when the synced tables change.
 */

type Col<T extends FitnessTable, K extends keyof FitnessRow<T>> = FitnessRow<T>[K];

const id = () => text().primaryKey();
const position = () => integer().notNull().default(0);
const notes = () => text();

export const fit_exercises = sqliteTable('fit_exercises', {
  id: id(),
  title: text().notNull(),
  type: text().$type<Col<'fit_exercises', 'type'>>().notNull(),
  equipment: text().$type<Col<'fit_exercises', 'equipment'>>().notNull(),
  primary_muscle: text().$type<Col<'fit_exercises', 'primary_muscle'>>().notNull(),
  secondary_muscles: text({ mode: 'json' }).$type<Col<'fit_exercises', 'secondary_muscles'>>().notNull(),
  aliases: text({ mode: 'json' }).$type<string[]>().notNull(),
  notes: notes(),
  pinned_note: text(),
  warmup_scheme: text({ mode: 'json' }).$type<NonNullable<Col<'fit_exercises', 'warmup_scheme'>>>(),
  source: text().$type<Col<'fit_exercises', 'source'>>().notNull(),
  catalog_id: text(),
  archived: integer({ mode: 'boolean' }).notNull(),
});

export const fit_routine_folders = sqliteTable('fit_routine_folders', {
  id: id(),
  title: text().notNull(),
  position: position(),
});

export const fit_routines = sqliteTable('fit_routines', {
  id: id(),
  folder_id: text(),
  title: text().notNull(),
  notes: notes(),
  position: position(),
});

export const fit_routine_exercises = sqliteTable(
  'fit_routine_exercises',
  {
    id: id(),
    routine_id: text().notNull(),
    exercise_id: text().notNull(),
    alternates: text({ mode: 'json' }).$type<string[]>().notNull(),
    position: position(),
    superset_group: integer(),
    rest_seconds: integer(),
    notes: notes(),
    progression: text({ mode: 'json' }).$type<NonNullable<Col<'fit_routine_exercises', 'progression'>>>(),
  },
  (t) => [index('fit_routine_exercises_routine_idx').on(t.routine_id)],
);

export const fit_routine_sets = sqliteTable(
  'fit_routine_sets',
  {
    id: id(),
    routine_exercise_id: text().notNull(),
    position: position(),
    type: text().$type<Col<'fit_routine_sets', 'type'>>().notNull(),
    reps_min: integer(),
    reps_max: integer(),
    weight_kg: real(),
    duration_s: real(),
    distance_m: real(),
    rpe_target: real(),
    rir_target: integer(),
  },
  (t) => [index('fit_routine_sets_exercise_idx').on(t.routine_exercise_id)],
);

export const fit_workouts = sqliteTable(
  'fit_workouts',
  {
    id: id(),
    routine_id: text(),
    schedule_slot: text(),
    title: text().notNull(),
    notes: notes(),
    started_at: text().notNull(),
    ended_at: text(),
    local_date: text().notNull(),
    gym_id: text(),
  },
  (t) => [index('fit_workouts_date_idx').on(t.local_date)],
);

export const fit_workout_exercises = sqliteTable(
  'fit_workout_exercises',
  {
    id: id(),
    workout_id: text().notNull(),
    exercise_id: text().notNull(),
    exercise_title: text().notNull(),
    substituted_for: text(),
    position: position(),
    superset_group: integer(),
    notes: notes(),
  },
  (t) => [
    index('fit_workout_exercises_workout_idx').on(t.workout_id),
    index('fit_workout_exercises_exercise_idx').on(t.exercise_id),
  ],
);

export const fit_workout_sets = sqliteTable(
  'fit_workout_sets',
  {
    id: id(),
    workout_exercise_id: text().notNull(),
    position: position(),
    type: text().$type<Col<'fit_workout_sets', 'type'>>().notNull(),
    weight_kg: real(),
    reps: integer(),
    duration_s: real(),
    distance_m: real(),
    rpe: real(),
    rir: integer(),
    custom_metric: real(),
    completed_at: text(),
    target_weight_kg: real(),
    target_reps: integer(),
    target_reason: text(),
  },
  (t) => [index('fit_workout_sets_exercise_idx').on(t.workout_exercise_id)],
);

export const fit_body_measurements = sqliteTable(
  'fit_body_measurements',
  {
    id: id(),
    date: text().notNull(),
    bf_percent: real(),
    lean_mass_kg: real(),
    neck_cm: real(),
    shoulder_cm: real(),
    chest_cm: real(),
    left_bicep_cm: real(),
    right_bicep_cm: real(),
    left_forearm_cm: real(),
    right_forearm_cm: real(),
    abdomen_cm: real(),
    waist_cm: real(),
    hips_cm: real(),
    left_thigh_cm: real(),
    right_thigh_cm: real(),
    left_calf_cm: real(),
    right_calf_cm: real(),
  },
  (t) => [index('fit_body_measurements_date_idx').on(t.date)],
);

export const fit_progress_photos = sqliteTable(
  'fit_progress_photos',
  {
    id: id(),
    date: text().notNull(),
    pose: text().$type<Col<'fit_progress_photos', 'pose'>>().notNull(),
    blob_sha256: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    content_type: text().$type<Col<'fit_progress_photos', 'content_type'>>().notNull(),
    note: text(),
  },
  (t) => [index('fit_progress_photos_date_idx').on(t.date)],
);

export const fit_schedule = sqliteTable('fit_schedule', {
  id: id(),
  mode: text().$type<Col<'fit_schedule', 'mode'>>().notNull(),
  week_start: text().$type<Col<'fit_schedule', 'week_start'>>().notNull(),
  slots: text({ mode: 'json' }).$type<Col<'fit_schedule', 'slots'>>().notNull(),
  active: integer({ mode: 'boolean' }).notNull(),
});

export const fit_schedule_moves = sqliteTable('fit_schedule_moves', {
  id: id(),
  from_date: text().notNull(),
  to_date: text().notNull(),
});

export const fit_settings = sqliteTable('fit_settings', {
  id: text().$type<'me'>().primaryKey(),
  modules: text({ mode: 'json' }).$type<Record<string, boolean>>().notNull(),
  unit_weight: text().$type<Col<'fit_settings', 'unit_weight'>>().notNull(),
  unit_distance: text().$type<Col<'fit_settings', 'unit_distance'>>().notNull(),
  unit_length: text().$type<Col<'fit_settings', 'unit_length'>>().notNull(),
  weight_step: real().notNull(),
  weight_step_unit: text().$type<Col<'fit_settings', 'weight_step_unit'>>().notNull(),
  warmup_scheme: text({ mode: 'json' }).$type<NonNullable<Col<'fit_settings', 'warmup_scheme'>>>(),
  goal_weight_min_kg: real(),
  goal_weight_max_kg: real(),
  default_rest_seconds: integer(),
  active_gym_id: text(),
});

/** A gym's equipment for plate math (F7), in the gym's unit. */
export const fit_gyms = sqliteTable('fit_gyms', {
  id: id(),
  name: text().notNull(),
  unit: text().$type<Col<'fit_gyms', 'unit'>>().notNull(),
  bars: text({ mode: 'json' }).$type<Col<'fit_gyms', 'bars'>>().notNull(),
  plates: text({ mode: 'json' }).$type<Col<'fit_gyms', 'plates'>>().notNull(),
  dumbbells: text({ mode: 'json' }).$type<Col<'fit_gyms', 'dumbbells'>>().notNull(),
  kettlebells: text({ mode: 'json' }).$type<Col<'fit_gyms', 'kettlebells'>>().notNull(),
  machines: text({ mode: 'json' }).$type<Col<'fit_gyms', 'machines'>>().notNull(),
  notes: notes(),
});

/** The synced tables, by wire name. */
export const fitTables = {
  fit_exercises,
  fit_routine_folders,
  fit_routines,
  fit_routine_exercises,
  fit_routine_sets,
  fit_workouts,
  fit_workout_exercises,
  fit_workout_sets,
  fit_body_measurements,
  fit_progress_photos,
  fit_schedule,
  fit_schedule_moves,
  fit_settings,
  fit_gyms,
} as const satisfies Record<FitnessTable, unknown>;

/*
 * Sync bookkeeping (device-only, never synced).
 */

/**
 * Local changes not yet acknowledged by the server, oldest first. At most one
 * per row: a later edit replaces the pending one (newest row, new change id).
 */
export const sync_outbox = sqliteTable(
  'sync_outbox',
  {
    seq: integer().primaryKey({ autoIncrement: true }),
    change_id: text().notNull().unique(),
    tbl: text().$type<FitnessTable>().notNull(),
    row_id: text().notNull(),
    op: text().$type<'insert' | 'update' | 'delete'>().notNull(),
    /** Server-clock ISO time of the edit (device clock + the last measured offset). */
    changed_at: text().notNull(),
    /** The row as written; null for deletes. */
    row: text({ mode: 'json' }).$type<Record<string, unknown>>(),
    /** The server rev the edit was made on top of (null: never synced). Diagnostic; the server resolves by time. */
    base_rev: integer(),
  },
  (t) => [uniqueIndex('sync_outbox_row_idx').on(t.tbl, t.row_id)],
);

/**
 * The server rev and `changed_at` of each row as last received (for
 * `base_rev`, and to send back what a server restored from a backup lost).
 */
export const sync_row_revs = sqliteTable(
  'sync_row_revs',
  {
    tbl: text().$type<FitnessTable>().notNull(),
    row_id: text().notNull(),
    rev: integer().notNull(),
    /** Server-clock ISO time of that version (null: recorded before this column). */
    changed_at: text(),
  },
  (t) => [uniqueIndex('sync_row_revs_pk').on(t.tbl, t.row_id)],
);

/** Changes the server refused (`rejected`): kept to show and diagnose, never retried. */
export const sync_rejected = sqliteTable('sync_rejected', {
  change_id: text().primaryKey(),
  tbl: text().notNull(),
  row_id: text().notNull(),
  code: text().notNull(),
  message: text().notNull(),
  at: text().notNull(),
});

/** One row (id 1): where this device is in the account's history. */
export const sync_state = sqliteTable('sync_state', {
  id: integer().primaryKey(),
  /** The account the local data belongs to (null until the first sync). */
  account_id: text(),
  server_id: text(),
  /** The `next` of the last pull page applied. */
  cursor: integer().notNull().default(0),
  /** The local rows have been offered to this server (bootstrap) since connecting to it. */
  bootstrapped: integer({ mode: 'boolean' }).notNull().default(false),
  last_synced_at: text(),
  /** server clock − device clock, from the last status call. */
  clock_offset_ms: integer().notNull().default(0),
  /** The newest `changed_at` (ms) this device has stamped; stamps only go forward. */
  last_change_ms: integer().notNull().default(0),
});

/**
 * Device-only state, by key (never synced): the live workout's rest timer and
 * stopwatch, the cached exercise catalog. Values are JSON.
 */
export const device_kv = sqliteTable('device_kv', {
  key: text().primaryKey(),
  value: text({ mode: 'json' }).$type<unknown>().notNull(),
});
