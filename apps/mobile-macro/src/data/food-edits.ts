import type { NutrientKey, Nutrients } from '@macrotracker/shared';
import type { Food, FoodInput } from './types';

const NUMBERS = [
  'kcal_per_serving',
  'protein_g',
  'carb_g',
  'fat_g',
  'fiber_g',
  'saturated_fat_g',
  'trans_fat_g',
  'cholesterol_mg',
  'sodium_mg',
  'sugar_g',
] as const;

const text = (s: string | null | undefined) => (s ?? '').trim();
/** Units are compared as `servingOptions` reads them. */
export const sameUnit = (a: string, b: string) => text(a).toLowerCase() === text(b).toLowerCase();

/**
 * What to save of an edited food when it may have synced since its form
 * opened: the food as it is `now`, with only what the form changed (`form`
 * against `opened`) written over it.
 */
export function editedFood(opened: Food, form: FoodInput, now: Food): FoodInput {
  const servings = editedServings(opened, form, now);
  const nutrientKeys = [
    ...new Set([...Object.keys(opened.nutrients), ...Object.keys(form.nutrients ?? {})]),
  ] as NutrientKey[];
  const typed = NUMBERS.filter((k) => (form[k] ?? null) !== opened[k]);
  const typedNutrients = nutrientKeys.filter((k) => form.nutrients?.[k] !== opened.nutrients[k]);
  const resized = form.serving_qty !== opened.serving_qty;
  if (
    !sameUnit(opened.serving_unit, now.serving_unit) &&
    (resized || typed.length > 0 || typedNutrients.length > 0 || servings.changed)
  ) {
    // No app of ours changes a unit, but sync would take one; what was typed here is in the old one.
    throw new Error('This food’s unit was changed on another device. Close it and open it again.');
  }

  const about = {
    name: text(form.name) === text(opened.name) ? now.name : form.name,
    brand: text(form.brand) === text(opened.brand) ? now.brand : form.brand,
    barcode: text(form.barcode) === text(opened.barcode) ? now.barcode : form.barcode,
    serving_unit: now.serving_unit,
    servings: servings.list,
  };
  // Two new serving sizes: the numbers of one don't fit the other, so the form's label is taken whole.
  if (resized && now.serving_qty !== opened.serving_qty && now.serving_qty !== form.serving_qty) {
    return { ...form, ...about };
  }

  // Typed for the size the form shows, which may not be the food's anymore.
  const scale = resized ? 1 : now.serving_qty / opened.serving_qty;
  const numbers = Object.fromEntries(
    NUMBERS.map((k) => {
      if (!typed.includes(k)) return [k, now[k]];
      const v = form[k] ?? null;
      return [k, v === null ? null : v * scale];
    }),
  ) as Pick<Food, (typeof NUMBERS)[number]>;
  const nutrients: Nutrients = { ...now.nutrients };
  for (const k of typedNutrients) {
    const v = form.nutrients?.[k];
    if (v === undefined) delete nutrients[k];
    else nutrients[k] = v * scale;
  }
  return { ...about, ...numbers, nutrients, serving_qty: resized ? form.serving_qty : now.serving_qty };
}

type Serving = NonNullable<FoodInput['servings']>[number];

/** The servings there are now, less those the form showed and lost, with its changes and new ones. */
function editedServings(opened: Food, form: FoodInput, now: Food): { list: Serving[]; changed: boolean } {
  const kept = new Map<string, Serving>();
  const added: Serving[] = [];
  for (const s of form.servings ?? []) {
    if (s.id !== undefined && opened.servings.some((o) => o.id === s.id)) kept.set(s.id, s);
    else added.push(s);
  }
  const shown = new Map(opened.servings.map((o) => [o.id, o]));
  let changed = added.length > 0 || kept.size < shown.size;
  const mine = [...added];
  const list: Serving[] = [];
  for (const s of now.servings) {
    const was = shown.get(s.id);
    const is = kept.get(s.id);
    if (was && !is) continue;
    if (!was || !is) list.push(s);
    else {
      const next = {
        id: s.id,
        label: is.label === was.label ? s.label : is.label,
        base_amount: is.base_amount === was.base_amount ? s.base_amount : is.base_amount,
      };
      list.push(next);
    }
  }
  for (const [id, was] of shown) {
    const is = kept.get(id);
    if (!is || (is.label === was.label && is.base_amount === was.base_amount)) continue;
    changed = true;
    // Removed on another device, but changed here: it's wanted.
    if (!now.servings.some((s) => s.id === id)) mine.push(is);
  }
  // Of two with one name, the form's: a name is what tells servings apart.
  const names = new Set(mine.map((s) => s.label.toLowerCase()));
  return { list: [...list.filter((s) => !names.has(s.label.toLowerCase())), ...mine], changed };
}
