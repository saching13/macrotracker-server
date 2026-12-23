import { randomUUID } from 'node:crypto';
import type { SyncTable } from '@macrotracker/shared';

/** A valid row of every synced table, each optional column included. */
export function sampleRow(
  table: SyncTable,
  over: Record<string, unknown> = {},
  uuid: () => string = randomUUID,
): Record<string, unknown> {
  const at = '2026-12-01T08:30:00.000123Z';
  const row = (): Record<string, unknown> => {
    switch (table) {
      case 'user_profile':
        return {
          id: 'me',
          sex: 'female',
          birth_date: '1990-02-03',
          height_cm: 170.5,
          activity_seed: 'light',
          unit_mass: 'kg',
          unit_energy: 'kcal',
          created_at: at,
        };
      case 'weight_entries':
        return {
          id: uuid(),
          local_date: '2026-12-01',
          weight_kg: 70.4,
          source: 'manual',
          health_uuid: null,
          created_at: at,
        };
      case 'body_metric_entries':
        return {
          id: uuid(),
          local_date: '2026-12-01',
          metric: 'waist',
          value: 80.5,
          source: 'manual',
          health_uuid: null,
          created_at: at,
        };
      case 'foods':
        return {
          id: uuid(),
          name: 'Oats',
          brand: 'Mill',
          barcode: '4006381333931',
          serving_qty: 100,
          serving_unit: 'g',
          kcal_per_serving: 380,
          protein_g: 13,
          carb_g: 60,
          fat_g: 7,
          fiber_g: 10,
          saturated_fat_g: 1.2,
          trans_fat_g: 0,
          cholesterol_mg: 0,
          sodium_mg: 5,
          sugar_g: 1,
          source: 'custom',
          is_favorite: 0,
          archived: 0,
          nutrients: '{"iron":4.2}',
        };
      case 'food_servings':
        return { id: uuid(), food_id: 'f1', label: 'cup', base_amount: 80, sort_order: 0 };
      case 'recipes':
        return {
          id: uuid(),
          name: 'Porridge',
          total_kcal: 760,
          total_protein_g: 26,
          total_carb_g: 120,
          total_fat_g: 14,
          created_at: at,
          servings: 2,
          total_weight_g: 200,
          archived: 0,
        };
      case 'recipe_items':
        return { id: uuid(), recipe_id: 'r1', food_id: 'f1', quantity: 200 };
      case 'log_entries':
        return {
          id: uuid(),
          local_date: '2026-12-01',
          meal: 'breakfast',
          food_id: 'f1',
          recipe_id: null,
          quantity: 80,
          kcal: 304,
          protein_g: 10.4,
          carb_g: 48,
          fat_g: 5.6,
          health_uuid: null,
          created_at: at,
          logged_time: '08:30',
          serving_label: 'cup',
          serving_amount: 1,
        };
      case 'programs':
        return {
          id: uuid(),
          goal_type: 'lose',
          rate_value: 0.5,
          rate_unit: 'pct_per_week',
          diet_style: 'balanced',
          protein_policy: 'g_per_kg',
          custom_protein_pct: null,
          custom_carb_pct: null,
          custom_fat_pct: null,
          program_style: 'coached',
          macro_style: 'balanced',
          protein_level: 'moderate',
          day_plan: '{"high":[6]}',
          calorie_floor: 'standard',
          training: 'none',
          goal_id: null,
          started_at: at,
          active: 1,
        };
      case 'goals':
        return {
          id: uuid(),
          goal_type: 'lose',
          start_date: '2026-12-01',
          start_weight_kg: 72,
          target_weight_kg: 68,
          rate_value: 0.5,
          rate_unit: 'pct_per_week',
          status: 'active',
          created_at: at,
          ended_at: null,
        };
      case 'targets':
        return {
          id: uuid(),
          effective_date: '2026-12-01',
          kcal: 2000,
          protein_g: 140,
          carb_g: 200,
          fat_g: 70,
          expenditure_estimate: 2300,
          generated_at: at,
          reason: 'check-in',
          weekday: null,
        };
      case 'app_meta':
        return { key: 'partial_days', value: '["2026-12-01"]' };
    }
  };
  return { ...row(), ...over };
}
