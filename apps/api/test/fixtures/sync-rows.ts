import { randomUUID } from 'node:crypto';
import type { SyncTable } from '@macrotracker/shared';

/** A valid row for each synced table, shaped as the app's SQLite stores it. */
export function sampleRow(
  table: SyncTable,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const id = randomUUID();
  // Dart's toIso8601String writes microseconds; they must survive the trip.
  const createdAt = '2026-10-30T07:15:42.123456Z';
  const rows: Record<SyncTable, Record<string, unknown>> = {
    user_profile: {
      id: 'me',
      sex: 'female',
      birth_date: '1990-04-12',
      height_cm: 168.5,
      activity_seed: 'moderate',
      unit_mass: 'kg',
      unit_energy: 'kcal',
      created_at: createdAt,
    },
    weight_entries: {
      id,
      local_date: '2026-10-30',
      weight_kg: 71.3,
      source: 'manual',
      health_uuid: null,
      created_at: createdAt,
    },
    body_metric_entries: {
      id,
      local_date: '2026-10-30',
      metric: 'waist_cm',
      value: 80.5,
      source: 'manual',
      health_uuid: null,
      created_at: createdAt,
    },
    foods: {
      id,
      name: 'Overnight oats',
      brand: null,
      barcode: null,
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 152.5,
      protein_g: 6.2,
      carb_g: 24.1,
      fat_g: 3.3,
      fiber_g: 4,
      saturated_fat_g: null,
      trans_fat_g: null,
      cholesterol_mg: null,
      sodium_mg: 40,
      sugar_g: 7.5,
      source: 'custom',
      is_favorite: 1,
      archived: 0,
      nutrients: '{"calcium":54,"iron":4.7,"vitamin_b12":0.4}',
    },
    food_servings: { id, food_id: randomUUID(), label: 'jar', base_amount: 250, sort_order: 0 },
    recipes: {
      id,
      name: 'Dal',
      total_kcal: 820,
      total_protein_g: 48,
      total_carb_g: 110,
      total_fat_g: 18,
      created_at: createdAt,
      servings: 4,
      total_weight_g: 1200.5,
      archived: 0,
    },
    recipe_items: { id, recipe_id: randomUUID(), food_id: randomUUID(), quantity: 150 },
    log_entries: {
      id,
      local_date: '2026-10-30',
      meal: 'breakfast',
      food_id: randomUUID(),
      recipe_id: null,
      quantity: 250,
      kcal: 381.25,
      protein_g: 15.5,
      carb_g: 60.25,
      fat_g: 8.25,
      health_uuid: null,
      created_at: createdAt,
      logged_time: '07:30',
      serving_label: 'jar',
      serving_amount: 1,
    },
    programs: {
      id,
      goal_type: 'lose',
      rate_value: 0.5,
      rate_unit: 'mass_per_week',
      diet_style: 'balanced',
      protein_policy: 'per_lbm',
      custom_protein_pct: null,
      custom_carb_pct: null,
      custom_fat_pct: null,
      program_style: 'coached',
      macro_style: 'balanced',
      protein_level: 'high',
      day_plan: '[{"kcal_share":1}]',
      calorie_floor: 'standard',
      training: 'lifting',
      goal_id: randomUUID(),
      started_at: createdAt,
      active: 1,
    },
    goals: {
      id,
      goal_type: 'lose',
      start_date: '2026-10-01',
      start_weight_kg: 74,
      target_weight_kg: 68,
      rate_value: 0.5,
      rate_unit: 'mass_per_week',
      status: 'active',
      created_at: createdAt,
      ended_at: null,
    },
    targets: {
      id,
      effective_date: '2026-10-27',
      kcal: 1850,
      protein_g: 140,
      carb_g: 190,
      fat_g: 60,
      expenditure_estimate: 2350.75,
      generated_at: createdAt,
      reason: 'weekly check-in',
      weekday: 1,
    },
    app_meta: { key: 'partial_days', value: '["2026-10-29"]' },
  };
  return { ...rows[table], ...overrides };
}

/** Columns added after the Flutter app's schema 11: it doesn't know them, and leaves them out of what it sends. */
export const NEW_COLUMNS = ['archived', 'nutrients'] as const;

/** A row as the Flutter app holds and sends it. */
export function asOldApp(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).filter(([column]) => !(NEW_COLUMNS as readonly string[]).includes(column)),
  );
}

export const keyOf = (table: SyncTable, row: Record<string, unknown>) =>
  String(table === 'app_meta' ? row.key : row.id);
