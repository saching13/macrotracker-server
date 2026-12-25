import type { SyncRow, SyncTable } from '@macrotracker/shared';
import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/*
 * The phone's local database (expo-sqlite, Drizzle). The screens read only
 * these tables; sync runs in the background (src/sync).
 *
 * The synced tables mirror the server's rows column for column
 * (packages/shared/src/sync/rows.ts), in the form they travel in: 0/1 for
 * booleans, JSON as text. The property names are the wire names, so a
 * selected row *is* a wire row. A column that's optional on the wire is also
 * nullable there, so the null an unset one reads back as is accepted by the
 * server; `__tests__/db/schema.test.ts` checks both.
 *
 * Only type imports from @macrotracker/shared here: drizzle-kit loads this
 * file in plain Node, where the shared package's TypeScript sources aren't
 * resolvable. (mobile-core's `sync-tables` imports only Drizzle, so it can.)
 *
 * A schema change is a migration: edit this file, then
 * `pnpm gen:migration --name …` in apps/mobile-macro (in the node container).
 */

type Col<T extends SyncTable, K extends keyof SyncRow<T>> = SyncRow<T>[K];
type Flag = 0 | 1;

const id = () => text().primaryKey();
const flag = () => integer().$type<Flag>();

export const user_profile = sqliteTable('user_profile', {
  id: text().$type<'me'>().primaryKey(),
  sex: text().notNull(),
  birth_date: text().notNull(),
  height_cm: real().notNull(),
  activity_seed: text().notNull(),
  unit_mass: text().notNull(),
  unit_energy: text().notNull(),
  created_at: text().notNull(),
});

export const weight_entries = sqliteTable(
  'weight_entries',
  {
    id: id(),
    local_date: text().notNull(),
    weight_kg: real().notNull(),
    source: text().notNull(),
    health_uuid: text(),
    created_at: text().notNull(),
  },
  (t) => [index('weight_entries_date_idx').on(t.local_date)],
);

export const body_metric_entries = sqliteTable(
  'body_metric_entries',
  {
    id: id(),
    local_date: text().notNull(),
    metric: text().notNull(),
    value: real().notNull(),
    source: text().notNull(),
    health_uuid: text(),
    created_at: text().notNull(),
  },
  (t) => [index('body_metric_entries_metric_idx').on(t.metric, t.local_date)],
);

/** A food's name, amounts and nutrients: the same columns for the account's foods and the bundled ones. */
const foodColumns = () => ({
  id: id(),
  name: text().notNull(),
  brand: text(),
  barcode: text(),
  /** What the numbers below are for, in `serving_unit` (100 g). */
  serving_qty: real().notNull(),
  serving_unit: text().notNull(),
  kcal_per_serving: real().notNull(),
  protein_g: real().notNull(),
  carb_g: real().notNull(),
  fat_g: real().notNull(),
  fiber_g: real(),
  saturated_fat_g: real(),
  trans_fat_g: real(),
  cholesterol_mg: real(),
  sodium_mg: real(),
  sugar_g: real(),
  /** JSON text (`parseNutrients`). */
  nutrients: text(),
});

/** The account's own foods: made, scanned or imported. */
export const foods = sqliteTable(
  'foods',
  {
    ...foodColumns(),
    source: text().$type<Col<'foods', 'source'>>().notNull(),
    is_favorite: flag().notNull(),
    archived: flag(),
  },
  (t) => [index('foods_barcode_idx').on(t.barcode)],
);

export const food_servings = sqliteTable(
  'food_servings',
  {
    id: id(),
    food_id: text().notNull(),
    label: text().notNull(),
    base_amount: real().notNull(),
    sort_order: integer().notNull(),
  },
  (t) => [index('food_servings_food_idx').on(t.food_id)],
);

export const recipes = sqliteTable('recipes', {
  id: id(),
  name: text().notNull(),
  total_kcal: real().notNull(),
  total_protein_g: real().notNull(),
  total_carb_g: real().notNull(),
  total_fat_g: real().notNull(),
  created_at: text().notNull(),
  servings: real().notNull(),
  total_weight_g: real(),
  archived: flag(),
});

export const recipe_items = sqliteTable(
  'recipe_items',
  {
    id: id(),
    recipe_id: text().notNull(),
    food_id: text().notNull(),
    quantity: real().notNull(),
  },
  (t) => [index('recipe_items_recipe_idx').on(t.recipe_id)],
);

export const log_entries = sqliteTable(
  'log_entries',
  {
    id: id(),
    local_date: text().notNull(),
    meal: text().notNull(),
    food_id: text(),
    recipe_id: text(),
    quantity: real().notNull(),
    kcal: real().notNull(),
    protein_g: real().notNull(),
    carb_g: real().notNull(),
    fat_g: real().notNull(),
    health_uuid: text(),
    created_at: text().notNull(),
    logged_time: text(),
    serving_label: text(),
    serving_amount: real(),
  },
  (t) => [index('log_entries_date_idx').on(t.local_date), index('log_entries_food_idx').on(t.food_id)],
);

export const programs = sqliteTable('programs', {
  id: id(),
  goal_type: text().notNull(),
  rate_value: real().notNull(),
  rate_unit: text().notNull(),
  diet_style: text().notNull(),
  protein_policy: text().notNull(),
  custom_protein_pct: integer(),
  custom_carb_pct: integer(),
  custom_fat_pct: integer(),
  program_style: text().notNull(),
  macro_style: text(),
  protein_level: text().notNull(),
  /** JSON text. */
  day_plan: text(),
  calorie_floor: text().notNull(),
  training: text().notNull(),
  goal_id: text(),
  started_at: text().notNull(),
  active: flag().notNull(),
});

export const goals = sqliteTable('goals', {
  id: id(),
  goal_type: text().notNull(),
  start_date: text().notNull(),
  start_weight_kg: real(),
  target_weight_kg: real(),
  rate_value: real().notNull(),
  rate_unit: text().notNull(),
  status: text().notNull(),
  created_at: text().notNull(),
  ended_at: text(),
});

export const targets = sqliteTable(
  'targets',
  {
    id: id(),
    effective_date: text().notNull(),
    kcal: real().notNull(),
    protein_g: real().notNull(),
    carb_g: real().notNull(),
    fat_g: real().notNull(),
    expenditure_estimate: real().notNull(),
    generated_at: text().notNull(),
    reason: text().notNull(),
    /** 1 (Monday) to 7; null: every day. */
    weekday: integer(),
  },
  (t) => [index('targets_date_idx').on(t.effective_date)],
);

/** Settings that belong to the account, not this phone (those are in `prefs`). */
export const app_meta = sqliteTable('app_meta', {
  key: text().$type<Col<'app_meta', 'key'>>().primaryKey(),
  value: text().notNull(),
});

/** The synced tables, by wire name. */
export const macroTables = {
  user_profile,
  weight_entries,
  body_metric_entries,
  foods,
  food_servings,
  recipes,
  recipe_items,
  log_entries,
  programs,
  goals,
  targets,
  app_meta,
} as const satisfies Record<SyncTable, unknown>;

// Sync bookkeeping (phone-only, never synced): the same tables in every app.
export { sync_outbox, sync_rejected, sync_row_revs, sync_state } from '@macrotracker/mobile-core/sync-tables';

/*
 * Phone-only tables. Sync, a reset, and signing in to another account never
 * touch them.
 */

/**
 * Foods that never sync: USDA's, copied from the bundled file
 * (src/db/reference-foods.ts), and INDB's Indian recipes, copied from the old
 * app if they're switched on there. Diary entries hold their ids.
 */
export const reference_foods = sqliteTable('reference_foods', {
  ...foodColumns(),
  source: text().$type<'usda' | 'indb'>().notNull(),
});

/** Stars on reference foods. */
export const reference_stars = sqliteTable('reference_stars', { food_id: text().primaryKey() });

/** This phone's settings, by key (src/prefs/prefs.ts). Values are JSON. */
export const prefs = sqliteTable('prefs', {
  key: text().primaryKey(),
  value: text({ mode: 'json' }).$type<unknown>().notNull(),
});

/**
 * What this app keeps in Apple Health or Health Connect, for each account
 * (src/health/sync.ts), and which weigh-ins it has read there (`imported`,
 * by their ids in Health), so that one deleted here stays deleted.
 */
export const health_records = sqliteTable(
  'health_records',
  {
    account_id: text().notNull(),
    kind: text().$type<'weight' | 'meal' | 'imported'>().notNull(),
    row_id: text().notNull(),
    /**
     * What it says there. Empty: it was being changed, so it may or may not
     * be there. Null: it was there and was removed.
     */
    fingerprint: text(),
    at: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.account_id, t.kind, t.row_id] })],
);
