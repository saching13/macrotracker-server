import {
  foodMacros,
  LABEL_DAILY_VALUES,
  NUTRIENTS,
  recipeMacros,
  scaleNutrients,
  type Macros,
  type Nutrients,
} from '@macrotracker/shared';
import type { Food, FoodInput, RecipeDetail } from '../data/types';
import { nutrientText } from '../ui/format';

/* What Amount shows of a food: its label, minerals and vitamins, for the amount chosen. */

const LABEL_ONLY = [
  'fiber_g',
  'saturated_fat_g',
  'trans_fat_g',
  'cholesterol_mg',
  'sodium_mg',
  'sugar_g',
] as const;
type LabelOnly = (typeof LABEL_ONLY)[number];

/** Null or left out: the source doesn't say. */
export interface Facts extends Macros, Partial<Record<LabelOnly, number | null>> {
  nutrients: Nutrients;
}

/** For `quantity` of the food's base unit. */
export function foodFacts(food: Food | FoodInput, quantity: number): Facts {
  const f = quantity / food.serving_qty;
  const facts: Facts = { ...foodMacros(food, quantity), nutrients: scaleNutrients(food.nutrients ?? {}, f) };
  for (const k of LABEL_ONLY) {
    const v = food[k];
    if (v !== null && v !== undefined) facts[k] = v * f;
  }
  return facts;
}

/**
 * For `servings` of a recipe: its own totals, and its ingredients' other
 * numbers added up. `partial` when some ingredient doesn't list one that
 * another does, so the real sum is higher.
 */
export function recipeFacts(recipe: RecipeDetail, servings: number): { facts: Facts; partial: boolean } {
  const share = servings / (recipe.servings > 0 ? recipe.servings : 1);
  const each = recipe.items.map((i) =>
    i.food && i.food.serving_qty > 0 ? foodFacts(i.food, i.quantity * share) : null,
  );
  const facts: Facts = { ...recipeMacros(recipe, servings), nutrients: {} };
  let partial = false;
  const add = (values: (number | null | undefined)[]): number | undefined => {
    const known = values.filter((v) => v !== null && v !== undefined);
    if (known.length === 0) return undefined;
    if (known.length < values.length) partial = true;
    return known.reduce((a, b) => a + b, 0);
  };
  for (const k of LABEL_ONLY) {
    const sum = add(each.map((e) => e?.[k]));
    if (sum !== undefined) facts[k] = sum;
  }
  for (const { key } of NUTRIENTS) {
    const sum = add(each.map((e) => e?.nutrients[key]));
    if (sum !== undefined) facts.nutrients[key] = sum;
  }
  return { facts, partial };
}

export interface FactRow {
  key: string;
  name: string;
  /** "3.8 g". */
  amount: string;
  /** Of the US daily value, in percent; null where there's none. */
  daily: number | null;
  /** Part of the row above it. */
  indent: boolean;
}

const LABEL: readonly {
  key: keyof Omit<Facts, 'nutrients' | 'kcal'>;
  name: string;
  unit: 'g' | 'mg';
  indent?: boolean;
}[] = [
  { key: 'fat_g', name: 'Total Fat', unit: 'g' },
  { key: 'saturated_fat_g', name: 'Saturated Fat', unit: 'g', indent: true },
  { key: 'trans_fat_g', name: 'Trans Fat', unit: 'g', indent: true },
  { key: 'cholesterol_mg', name: 'Cholesterol', unit: 'mg' },
  { key: 'sodium_mg', name: 'Sodium', unit: 'mg' },
  { key: 'carb_g', name: 'Total Carbs', unit: 'g' },
  { key: 'fiber_g', name: 'Fiber', unit: 'g', indent: true },
  { key: 'sugar_g', name: 'Sugars', unit: 'g', indent: true },
  { key: 'protein_g', name: 'Protein', unit: 'g' },
];

const percent = (v: number, of: number) => Math.round((v / of) * 100);

/** The label's rows, only those the source lists. */
export function labelRows(facts: Facts): FactRow[] {
  return LABEL.flatMap(({ key, name, unit, indent = false }) => {
    const v = facts[key];
    if (v === null || v === undefined) return [];
    const daily =
      key in LABEL_DAILY_VALUES ? LABEL_DAILY_VALUES[key as keyof typeof LABEL_DAILY_VALUES] : null;
    return [
      { key, name, amount: nutrientText(v, unit), daily: daily === null ? null : percent(v, daily), indent },
    ];
  });
}

export const nutrientRows = (facts: Facts, group: 'mineral' | 'vitamin'): FactRow[] =>
  NUTRIENTS.filter((n) => n.group === group).flatMap(({ key, name, unit, dailyValue }) => {
    const v = facts.nutrients[key];
    if (v === undefined) return [];
    return [{ key, name, amount: nutrientText(v, unit), daily: percent(v, dailyValue), indent: false }];
  });
