/**
 * The ways to measure a food. Port of the app's
 * `lib/core/foods/serving_units.dart`.
 */
import {
  GRAMS_PER_KILOGRAM,
  GRAMS_PER_OUNCE,
  ML_PER_CENTILITER,
  ML_PER_CUP,
  ML_PER_DECILITER,
  ML_PER_FLUID_OUNCE,
  ML_PER_LITER,
  ML_PER_TABLESPOON,
  ML_PER_TEASPOON,
} from '../units.js';
import { NUMBER_IN_TEXT, readPrintedNumber } from './amount.js';

/** A named serving ("bottle", 500 ml), as in `food_servings`. */
export interface NamedServing {
  label: string;
  /** How much of the food's base unit (`serving_unit`) one holds. */
  base_amount: number;
}

/** A named serving, or a standard unit ("g", "cup"). */
export interface ServingOption extends NamedServing {
  named: boolean;
}

/** "500", "12.5", "0.33": no zeros at the end. */
export function formatAmount(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(v < 10 ? 2 : 1).replace(/\.?0+$/, '');
}

/** "bottle (500 ml)" for a named serving, "g" for a unit. */
export const describeServing = (o: ServingOption, baseUnit: string) =>
  o.named ? `${o.label} (${formatAmount(o.base_amount)} ${baseUnit})` : o.label;

const unit = (label: string, base_amount: number): ServingOption => ({ label, base_amount, named: false });
const MASS_OPTIONS = [unit('g', 1), unit('oz', GRAMS_PER_OUNCE)];
const VOLUME_OPTIONS = [
  unit('ml', 1),
  unit('fl oz', ML_PER_FLUID_OUNCE),
  unit('cup', ML_PER_CUP),
  unit('tbsp', ML_PER_TABLESPOON),
  unit('tsp', ML_PER_TEASPOON),
  unit('L', ML_PER_LITER),
];

/**
 * Every way to log a food whose base unit is `baseUnit`: g, ml, or its own
 * ("slice"). Named servings come first, and the first is the default.
 */
export function servingOptions(baseUnit: string, named: readonly NamedServing[]): ServingOption[] {
  const base = baseUnit.toLowerCase();
  const units = base === 'g' ? MASS_OPTIONS : base === 'ml' ? VOLUME_OPTIONS : [unit(baseUnit, 1)];
  return [
    ...named
      .filter((s) => s.base_amount > 0)
      .map((s) => ({ label: s.label, base_amount: s.base_amount, named: true })),
    ...units,
  ];
}

/** The amount to start with: one, or in the base unit the food's reference amount (100 g). */
export const defaultAmount = (o: ServingOption, referenceQty: number) =>
  !o.named && o.base_amount === 1 ? referenceQty : 1;

const METRIC_AMOUNTS = new RegExp(`${NUMBER_IN_TEXT}\\s*(?:ml|cl|dl|l|g|kg|mg|oz|fl\\.? ?oz)\\b`, 'gi');
const COUNT = new RegExp(`^${NUMBER_IN_TEXT}`);

/**
 * One serving from a label's words and its size in the base unit: "2 biscuits
 * (25 g)" of 25 is a biscuit of 12.5; "1/2 cup (120 ml)" of 120 is a cup of 240.
 */
export function parseLabelServing(
  text: string | null | undefined,
  qty: number | null | undefined,
): NamedServing | null {
  if (qty === null || qty === undefined || !(qty > 0)) return null;
  // Without the part in parentheses and any metric amount, the name is left.
  const words = (text ?? '')
    .trim()
    .replace(/\(.*?\)/g, ' ')
    .replace(METRIC_AMOUNTS, ' ')
    .trim();
  const count = readPrintedNumber(COUNT.exec(words)?.[0] ?? '') || 1;
  let label = words.replace(COUNT, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!/[a-z]/.test(label)) label = 'serving';
  if (count > 1 && label.endsWith('s')) label = label.slice(0, -1);
  return { label, base_amount: qty / count };
}

const METRIC_UNITS: Record<string, { unit: 'g' | 'ml'; size: number }> = {
  ml: { unit: 'ml', size: 1 },
  cl: { unit: 'ml', size: ML_PER_CENTILITER },
  dl: { unit: 'ml', size: ML_PER_DECILITER },
  l: { unit: 'ml', size: ML_PER_LITER },
  g: { unit: 'g', size: 1 },
  kg: { unit: 'g', size: GRAMS_PER_KILOGRAM },
};
const QUANTITY = new RegExp(`(${NUMBER_IN_TEXT})\\s*(ml|cl|dl|l|g|kg)\\b`, 'i');

/** The first metric amount in a package's text ("1.5 L", "33 cl", "1/2 kg"), in ml or g. */
export function parseMetricQuantity(
  text: string | null | undefined,
): { amount: number; unit: 'g' | 'ml' } | null {
  const m = QUANTITY.exec(text ?? '');
  if (!m) return null;
  const n = readPrintedNumber(m[1]!);
  const u = METRIC_UNITS[m[2]!.toLowerCase()]!;
  return n === null ? null : { amount: n * u.size, unit: u.unit };
}
