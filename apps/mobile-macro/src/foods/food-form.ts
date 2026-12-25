import { type NamedServing, NUTRIENTS, type NutrientKey, type Nutrients, units } from '@macrotracker/shared';
import type { Food, FoodInput } from '../data/types';
import type { Energy } from '../ui/energy';
import { fieldText, readAmount, readNutrient } from './numbers';

/*
 * The food form's rules, without React: a draft holds what's typed, and
 * `checkFood` turns it into a food to save or says what's missing.
 */

/** The food's columns that hold its label, in the form's order. A food always has the first four. */
export const LABEL = [
  { key: 'kcal_per_serving', name: 'Calories', unit: 'kcal' },
  { key: 'protein_g', name: 'Protein', unit: 'g' },
  { key: 'carb_g', name: 'Carbs', unit: 'g' },
  { key: 'fat_g', name: 'Fat', unit: 'g' },
  { key: 'saturated_fat_g', name: 'Saturated Fat', unit: 'g' },
  { key: 'trans_fat_g', name: 'Trans Fat', unit: 'g' },
  { key: 'cholesterol_mg', name: 'Cholesterol', unit: 'mg' },
  { key: 'sodium_mg', name: 'Sodium', unit: 'mg' },
  { key: 'fiber_g', name: 'Fiber', unit: 'g' },
  { key: 'sugar_g', name: 'Sugars', unit: 'g' },
] as const;
export const MACRO_FIELDS = LABEL.slice(0, 4);
export const OTHER_LABEL_FIELDS = LABEL.slice(4);

type MacroKey = 'kcal_per_serving' | 'protein_g' | 'carb_g' | 'fat_g';
export type LabelKey = (typeof LABEL)[number]['key'];
export type OtherLabelKey = Exclude<LabelKey, MacroKey>;
export type NumberKey = LabelKey | NutrientKey;

export interface ServingDraft {
  key: string;
  label: string;
  amount: string;
}

export interface FoodDraft {
  name: string;
  brand: string;
  barcode: string;
  /** How much the numbers are for, in `unit`. */
  qty: string;
  /** `named`: the food is counted in something of its own, `unitName`. */
  unit: 'g' | 'ml' | 'named';
  unitName: string;
  /** What a named serving weighs, or its volume, in `weightUnit` (`units.SERVING_WEIGHT_UNITS`). Blank: not known. */
  weight: string;
  weightUnit: string;
  /** Blank or left out: not known. */
  numbers: Partial<Record<NumberKey, string>>;
  servings: ServingDraft[];
}

/** What the form starts from: a food, or only what's known about a new one. */
export type FoodStart = Partial<Food> | Partial<FoodInput>;

const numberOf = (f: FoodStart, key: NumberKey): number | null =>
  (f as Partial<Record<NumberKey, number | null>>)[key] ??
  (f.nutrients as Nutrients)?.[key as NutrientKey] ??
  null;

/** What the calories are typed in. They're stored in kcal. */
type EnergyUnit = Energy['unit'];
const wire = (unit: EnergyUnit) => (unit === 'kJ' ? 'kj' : 'kcal');
const typedAs = (key: NumberKey, v: number, unit: EnergyUnit) =>
  key === 'kcal_per_serving' ? units.kcalToDisplay(v, wire(unit)) : v;

const KEYS: readonly NumberKey[] = [...LABEL.map((l) => l.key), ...NUTRIENTS.map((n) => n.key)];

export function foodDraft(f: FoodStart, energy: EnergyUnit = 'kcal'): FoodDraft {
  const unit = f.serving_unit ?? 'g';
  const metric = unit.toLowerCase();
  const numbers: FoodDraft['numbers'] = {};
  for (const key of KEYS) {
    const v = numberOf(f, key);
    if (v !== null) numbers[key] = fieldText(typedAs(key, v, energy));
  }
  return {
    name: f.name ?? '',
    brand: f.brand ?? '',
    barcode: f.barcode ?? '',
    qty: fieldText(f.serving_qty ?? 100),
    unit: metric === 'g' || metric === 'ml' ? metric : 'named',
    unitName: metric === 'g' || metric === 'ml' ? '' : unit,
    weight: '',
    weightUnit: 'g',
    numbers,
    servings: (f.servings ?? []).map((s, i) => ({
      key: `stored-${i}`,
      label: s.label,
      amount: fieldText(s.base_amount),
    })),
  };
}

/** What the serving is counted in. */
export const unitOf = (d: FoodDraft): string =>
  d.unit === 'named' ? d.unitName.trim() || 'serving' : d.unit;

const hasWeight = (d: FoodDraft) => d.unit === 'named' && d.weight.trim() !== '';

/** What the food itself is counted in: with a serving's weight known, g or ml. */
export const baseUnitOf = (d: FoodDraft): string =>
  hasWeight(d) ? units.servingToBase(1, d.weightUnit).base : unitOf(d);

/** "1 slice (30 g)" */
export const servingOf = (d: FoodDraft): string =>
  `${d.qty.trim() || '?'} ${unitOf(d)}${hasWeight(d) ? ` (${d.weight.trim()} ${d.weightUnit})` : ''}`;

/** Which part of the form a problem is in. */
export type FormPart = 'about' | 'serving' | 'macros' | 'label' | 'nutrients' | 'servings';

export type FoodCheck =
  | { ok: true; food: FoodInput }
  /** `typed`: something typed can't be read. Otherwise it's something still missing. */
  | { ok: false; reason: string; part: FormPart; typed: boolean };

class Problem extends Error {
  constructor(
    readonly part: FormPart,
    readonly typed: boolean,
    reason: string,
  ) {
    super(reason);
  }
}

/**
 * The food as typed, or the first thing in the way of saving it. `start` is
 * the food the form was opened with: a field nobody touched keeps the stored
 * number, not the shorter one on the screen.
 */
export function checkFood(d: FoodDraft, start: FoodStart = {}, energy: EnergyUnit = 'kcal'): FoodCheck {
  const before = foodDraft(start, energy);
  try {
    return { ok: true, food: readFood(d, start, before, energy) };
  } catch (e) {
    if (e instanceof Problem) return { ok: false, reason: e.message, part: e.part, typed: e.typed };
    throw e;
  }
}

function readFood(d: FoodDraft, start: FoodStart, before: FoodDraft, energy: EnergyUnit): FoodInput {
  const name = d.name.trim();
  if (!name) throw new Problem('about', false, 'Enter a name.');
  const barcode = d.barcode.replace(/[\s-]/g, '');
  if (d.barcode !== before.barcode && barcode !== '' && !/^\d{8,14}$/.test(barcode)) {
    throw new Problem('about', true, 'A barcode has 8 to 14 digits.');
  }

  let serving_qty = start.serving_qty;
  if (serving_qty === undefined || d.qty !== before.qty) {
    const r = readAmount(d.qty);
    if (!r.ok) throw new Problem('serving', d.qty.trim() !== '', `Serving amount: ${r.reason}`);
    serving_qty = r.value;
  }
  if (!(serving_qty > 0)) throw new Problem('serving', true, 'The serving amount must be more than 0.');
  if (d.unit === 'named' && !d.unitName.trim()) {
    throw new Problem('serving', false, 'Enter a name for the serving.');
  }
  // 4 pieces of 100 g: a food in grams, with a piece of 25 g to log it by.
  const weighed: NamedServing[] = [];
  if (hasWeight(d)) {
    const r = readAmount(d.weight);
    if (!r.ok) throw new Problem('serving', true, `Weight: ${r.reason}`);
    const { amount } = units.servingToBase(r.value, d.weightUnit);
    weighed.push({ label: d.unitName.trim(), base_amount: amount / serving_qty });
    serving_qty = amount;
  }

  const read = (key: NumberKey, label: string, part: FormPart): number | null => {
    const text = d.numbers[key] ?? '';
    const stored = numberOf(start, key);
    if (stored !== null && text === before.numbers[key]) return stored;
    const r = readNutrient(text);
    if (r && !r.ok) throw new Problem(part, true, `${label}: ${r.reason}`);
    if (!r) return null;
    return key === 'kcal_per_serving' ? units.displayToKcal(r.value, wire(energy)) : r.value;
  };
  const macros = {} as Record<MacroKey, number>;
  for (const { key, name: label } of MACRO_FIELDS) {
    const v = read(key, label, 'macros');
    // Every food has these four, so "not known" can't be saved, and 0 mustn't be guessed.
    if (v === null) throw new Problem('macros', false, `Enter the ${label.toLowerCase()}, or 0.`);
    macros[key as MacroKey] = v;
  }
  const label: Partial<Record<OtherLabelKey, number | null>> = {};
  for (const { key, name: title } of OTHER_LABEL_FIELDS)
    label[key as OtherLabelKey] = read(key, title, 'label');
  const nutrients: Nutrients = {};
  for (const { key, name: title } of NUTRIENTS) {
    const v = read(key, title, 'nutrients');
    if (v !== null) nutrients[key] = v;
  }

  return {
    name,
    brand: d.brand.trim() || null,
    barcode: d.barcode === before.barcode ? (start.barcode ?? null) : barcode || null,
    serving_qty,
    serving_unit:
      d.unit === before.unit && d.unitName === before.unitName && !hasWeight(d)
        ? (start.serving_unit ?? unitOf(d))
        : baseUnitOf(d),
    ...macros,
    ...label,
    nutrients,
    servings: [...weighed, ...readServings(d, start, before, weighed)],
  };
}

function readServings(d: FoodDraft, start: FoodStart, before: FoodDraft, weighed: readonly NamedServing[]) {
  const names = new Set(weighed.map((s) => s.label.toLowerCase()));
  return d.servings
    .filter((s) => s.label.trim() !== '' || s.amount.trim() !== '')
    .map((s) => {
      const label = s.label.trim();
      if (!label) throw new Problem('servings', false, `Enter a name for the serving of ${s.amount.trim()}.`);
      if (names.has(label.toLowerCase())) {
        throw new Problem('servings', true, `Two servings are called “${label}”.`);
      }
      names.add(label.toLowerCase());
      const at = before.servings.findIndex((b) => b.key === s.key);
      if (at !== -1 && before.servings[at]!.amount === s.amount) {
        return { ...idOf(start, at), label, base_amount: start.servings![at]!.base_amount };
      }
      const r = readAmount(s.amount);
      if (!r.ok) throw new Problem('servings', s.amount.trim() !== '', `“${label}”: ${r.reason}`);
      return { ...idOf(start, at), label, base_amount: r.value };
    });
}

/** A stored serving's id, so saving can tell a changed one from a new one. */
function idOf(start: FoodStart, at: number): { id?: string } {
  const s: { id?: string } | undefined = start.servings?.[at];
  return s?.id === undefined ? {} : { id: s.id };
}

/**
 * What the macros come to in kcal (4, 4 and 9 kcal a gram) when that's far from the
 * calories typed; null when they fit, or something isn't filled in. Only a
 * hint: alcohol, fiber and rounding on labels all make them differ.
 */
export function calorieMismatch(d: FoodDraft, energy: EnergyUnit = 'kcal'): number | null {
  const [typed, protein, carbs, fat] = MACRO_FIELDS.map(({ key }) => {
    const r = readNutrient(d.numbers[key] ?? '');
    return r?.ok ? r.value : null;
  });
  if (typed == null || protein == null || carbs == null || fat == null) return null;
  const kcal = units.displayToKcal(typed, wire(energy));
  const sum = protein * 4 + carbs * 4 + fat * 9;
  const off = Math.abs(kcal - sum);
  return off > 10 && off > 0.15 * Math.max(kcal, sum) ? Math.round(sum) : null;
}
