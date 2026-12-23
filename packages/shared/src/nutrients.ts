/**
 * Minerals and vitamins: the keys of a food's `nutrients` column, in the order
 * they're shown, with the US daily values (21 CFR 101.9, adults). Pure, like
 * the rest of the shared rules.
 */

const LIST = [
  { key: 'calcium', name: 'Calcium', unit: 'mg', group: 'mineral', dailyValue: 1300 },
  { key: 'iron', name: 'Iron', unit: 'mg', group: 'mineral', dailyValue: 18 },
  { key: 'magnesium', name: 'Magnesium', unit: 'mg', group: 'mineral', dailyValue: 420 },
  { key: 'phosphorus', name: 'Phosphorus', unit: 'mg', group: 'mineral', dailyValue: 1250 },
  { key: 'potassium', name: 'Potassium', unit: 'mg', group: 'mineral', dailyValue: 4700 },
  { key: 'zinc', name: 'Zinc', unit: 'mg', group: 'mineral', dailyValue: 11 },
  { key: 'copper', name: 'Copper', unit: 'mg', group: 'mineral', dailyValue: 0.9 },
  { key: 'manganese', name: 'Manganese', unit: 'mg', group: 'mineral', dailyValue: 2.3 },
  { key: 'selenium', name: 'Selenium', unit: 'µg', group: 'mineral', dailyValue: 55 },
  { key: 'vitamin_a', name: 'Vitamin A', unit: 'µg', group: 'vitamin', dailyValue: 900 },
  { key: 'vitamin_c', name: 'Vitamin C', unit: 'mg', group: 'vitamin', dailyValue: 90 },
  { key: 'vitamin_d', name: 'Vitamin D', unit: 'µg', group: 'vitamin', dailyValue: 20 },
  { key: 'vitamin_e', name: 'Vitamin E', unit: 'mg', group: 'vitamin', dailyValue: 15 },
  { key: 'vitamin_k', name: 'Vitamin K', unit: 'µg', group: 'vitamin', dailyValue: 120 },
  { key: 'thiamin', name: 'Thiamin', unit: 'mg', group: 'vitamin', dailyValue: 1.2 },
  { key: 'riboflavin', name: 'Riboflavin', unit: 'mg', group: 'vitamin', dailyValue: 1.3 },
  { key: 'niacin', name: 'Niacin', unit: 'mg', group: 'vitamin', dailyValue: 16 },
  { key: 'pantothenic_acid', name: 'Pantothenic Acid', unit: 'mg', group: 'vitamin', dailyValue: 5 },
  { key: 'vitamin_b6', name: 'Vitamin B6', unit: 'mg', group: 'vitamin', dailyValue: 1.7 },
  { key: 'folate', name: 'Folate', unit: 'µg', group: 'vitamin', dailyValue: 400 },
  { key: 'vitamin_b12', name: 'Vitamin B12', unit: 'µg', group: 'vitamin', dailyValue: 2.4 },
] as const;

export type NutrientKey = (typeof LIST)[number]['key'];

export interface Nutrient {
  key: NutrientKey;
  name: string;
  /** The unit its amounts are stored and shown in. */
  unit: 'mg' | 'µg';
  group: 'mineral' | 'vitamin';
  dailyValue: number;
}

export const NUTRIENTS: readonly Nutrient[] = LIST;

/** Amounts per the food's `serving_qty`, like its macros. One the source doesn't give is left out, never 0. */
export type Nutrients = Partial<Record<NutrientKey, number>>;

/** Daily values for what the nutrition label lists, by the food column that holds each. */
export const LABEL_DAILY_VALUES = {
  fat_g: 78,
  saturated_fat_g: 20,
  cholesterol_mg: 300,
  sodium_mg: 2300,
  carb_g: 275,
  fiber_g: 28,
  protein_g: 50,
} as const;

const KEYS: ReadonlySet<string> = new Set(NUTRIENTS.map((n) => n.key));

const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The JSON's object, or null when it isn't valid JSON or isn't an object. */
function readObject(json: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(json) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Why a `nutrients` value can't be stored, or null when it can. */
export function nutrientsProblem(json: string): string | null {
  const value = readObject(json);
  if (!value) return 'not a JSON object';
  for (const [key, amount] of Object.entries(value)) {
    if (!KEYS.has(key)) return `unknown nutrient ${key.slice(0, 40)}`;
    if (!isAmount(amount)) return `${key} must be a number, 0 or more`;
  }
  return null;
}

/** A food's `nutrients` column. Whatever can't be read is left out, so a bad value never breaks a screen. */
export function parseNutrients(json: string | null | undefined): Nutrients {
  const value = json ? readObject(json) : null;
  const out: Nutrients = {};
  if (!value) return out;
  for (const { key } of NUTRIENTS) {
    const amount = Object.hasOwn(value, key) ? value[key] : undefined;
    if (isAmount(amount)) out[key] = amount;
  }
  return out;
}

/** The nutrients in `factor` times as much food. */
export function scaleNutrients(n: Nutrients, factor: number): Nutrients {
  const out: Nutrients = {};
  for (const { key } of NUTRIENTS) {
    const amount = n[key];
    if (amount !== undefined) out[key] = amount * factor;
  }
  return out;
}
