import type { Food, FoodServing, FoodSource, PickedItem, RecentFood } from './types';
import {
  barcodeForms,
  defaultAmount,
  foodVocabulary,
  parseNutrients,
  searchFoods as search,
  servingOptions,
  type NamedServing,
  type Nutrients,
  type ServingOption,
  type SyncRow,
} from '@macrotracker/shared';
import { and, asc, desc, eq, inArray, isNotNull, max, sql } from 'drizzle-orm';
import { food_servings, foods, log_entries, reference_foods, reference_stars } from '../db/schema';
import type { LocalTable, MacroData } from './macro-data';
import { recipesById } from './recipes';

/* Reading foods: the account's own, and the phone's reference foods (USDA, INDB), as one kind of thing. */

type OwnRow = typeof foods.$inferSelect;
type ReferenceRow = typeof reference_foods.$inferSelect;

/** What every read of foods depends on. */
export const FOOD_TABLES = [
  'foods',
  'food_servings',
  'reference_foods',
  'reference_stars',
] as const satisfies readonly LocalTable[];

export const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

function toFood(
  row: OwnRow | ReferenceRow,
  o: { source: FoodSource; is_favorite: boolean; archived: boolean; servings: FoodServing[] },
): Food {
  const { nutrients, ...rest } = row;
  return {
    ...rest,
    ...o,
    nutrients: parseNutrients(nutrients),
    reference: o.source === 'usda' || o.source === 'indb',
  };
}

/** The account's own foods by id, hidden ones too: past entries still name them. */
function ownFoods(data: MacroData): Map<string, Food> {
  return data.cached('own-foods', ['foods', 'food_servings'], () => {
    const servings = new Map<string, FoodServing[]>();
    const rows = data.db
      .select()
      .from(food_servings)
      .orderBy(asc(food_servings.sort_order), asc(food_servings.label))
      .all();
    for (const { id, food_id, label, base_amount } of rows) {
      const list = servings.get(food_id) ?? [];
      list.push({ id, label, base_amount });
      servings.set(food_id, list);
    }
    const own = data.db.select().from(foods).orderBy(asc(foods.id)).all();
    return new Map(
      own.map((row) => [
        row.id,
        toFood(row, {
          source: row.source,
          is_favorite: row.is_favorite === 1,
          archived: row.archived === 1,
          servings: servings.get(row.id) ?? [],
        }),
      ]),
    );
  });
}

const stars = (data: MacroData): ReadonlySet<string> =>
  data.cached(
    'stars',
    ['reference_stars'],
    () =>
      new Set(
        data.db
          .select()
          .from(reference_stars)
          .all()
          .map((s) => s.food_id),
      ),
  );

/** Foods by id, own before reference, in the order asked for; ones not on this phone are left out. */
export function foodsById(data: MacroData, ids: readonly string[]): Food[] {
  const own = ownFoods(data);
  const others = [...new Set(ids.filter((id) => !own.has(id)))];
  const found = new Map<string, Food>();
  if (others.length > 0) {
    const starred = stars(data);
    for (const row of data.db
      .select()
      .from(reference_foods)
      .where(inArray(reference_foods.id, others))
      .all()) {
      found.set(
        row.id,
        toFood(row, {
          source: row.source,
          is_favorite: starred.has(row.id),
          archived: false,
          servings: [],
        }),
      );
    }
  }
  return ids.flatMap((id) => own.get(id) ?? found.get(id) ?? []);
}

export const foodById = (data: MacroData, id: string): Food | null => foodsById(data, [id])[0] ?? null;

/** Those of the picked things whose own food or recipe has been deleted since, here or on another device. */
export function deletedPicks(data: MacroData, items: readonly PickedItem[]): ReadonlySet<PickedItem> {
  const own = ownFoods(data);
  const recipes = recipesById(data);
  const deleted = (row: { archived: boolean } | undefined) => !row || row.archived;
  return new Set(
    items.filter(
      (i) =>
        (i.food_id !== null && !i.reference && deleted(own.get(i.food_id))) ||
        (i.recipe_id !== null && deleted(recipes.get(i.recipe_id))),
    ),
  );
}

/** My Foods: made here or saved from a barcode, by name. Imported ones are found by searching. */
export const myFoods = (data: MacroData): Food[] =>
  data.cached('my-foods', ['foods', 'food_servings'], () =>
    [...ownFoods(data).values()].filter((f) => !f.archived && f.source !== 'import').sort(byName),
  );

/** Starred foods, by name. */
export function favoriteFoods(data: MacroData): Food[] {
  const own = [...ownFoods(data).values()].filter((f) => f.is_favorite && !f.archived);
  return [...own, ...foodsById(data, [...stars(data)]).filter((f) => f.reference)].sort(byName);
}

/**
 * The own food with this barcode, in any of the forms scanners give it; not a
 * hidden one. With `unit`, only one that counts in it.
 */
export function foodByBarcode(data: MacroData, code: string, unit?: string): Food | null {
  const forms = barcodeForms(code);
  const found = [...ownFoods(data).values()].filter((f) => f.barcode !== null && forms.includes(f.barcode));
  return found.find((f) => !f.archived && (unit === undefined || sameUnit(f.serving_unit, unit))) ?? null;
}
const sameUnit = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Every form of the barcodes of own foods, without hidden ones. */
export const ownBarcodes = (data: MacroData): ReadonlySet<string> =>
  data.cached(
    'own-barcodes',
    ['foods', 'food_servings'],
    () =>
      new Set(
        [...ownFoods(data).values()].flatMap((f) =>
          f.barcode && !f.archived ? barcodeForms(f.barcode) : [],
        ),
      ),
  );

// ── search ──

interface Listed {
  id: string;
  name: string;
  brand: string | null;
  is_favorite: boolean;
}

/** Only what a search looks at. The reference list is read once; the rest is small. */
function searchList(data: MacroData): Listed[] {
  const reference = data.cached('reference-list', ['reference_foods'], () =>
    data.db
      .select({ id: reference_foods.id, name: reference_foods.name, brand: reference_foods.brand })
      .from(reference_foods)
      .orderBy(asc(reference_foods.id))
      .all()
      .map((f) => ({ ...f, is_favorite: false })),
  );
  return data.cached('search-list', FOOD_TABLES, () => {
    const starred = stars(data);
    const own = [...ownFoods(data).values()].filter((f) => !f.archived);
    return [
      ...own,
      ...(starred.size === 0
        ? reference
        : reference.map((f) => (starred.has(f.id) ? { ...f, is_favorite: true } : f))),
    ];
  });
}

export interface FoodSearch {
  foods: Food[];
  /** The search that was run instead, when nothing matched what was typed. */
  corrected: string | null;
}

/** Own and reference foods matching `q`, best first; hidden ones never. */
export function searchFoods(data: MacroData, q: string): FoodSearch {
  const list = searchList(data);
  const vocabulary = () =>
    data.cached('vocabulary', FOOD_TABLES, () => foodVocabulary(list.map((f) => f.name)));
  const found = search(list, q, vocabulary);
  return {
    foods: foodsById(
      data,
      found.foods.map((f) => f.id),
    ),
    corrected: found.corrected,
  };
}

// ── recent ──

const same = (a: number, b: number) => Math.abs(a - b) < 0.001 * Math.max(1, Math.abs(a));

interface Measured {
  option: ServingOption;
  amount: number;
}
interface Logged {
  quantity: number;
  serving_label: string | null;
  serving_amount: number | null;
}
interface Measurable {
  serving_qty: number;
  serving_unit: string;
  servings: readonly NamedServing[];
}

/** g, oz, ml, cup… at the size it always has. */
const isStandard = (label: string, size: number) =>
  ['g', 'ml'].some((base) =>
    servingOptions(base, []).some((o) => o.label === label && same(o.base_amount, size)),
  );

/**
 * The serving and amount an entry was logged with. Null when it was a unit the
 * food doesn't have: sync takes a food with a changed unit, and 40 g of what is
 * now counted in bars would read as 40 bars.
 */
function loggedServing(food: Measurable, entry: Logged): Measured | null {
  const { quantity, serving_label: label, serving_amount: amount } = entry;
  const options = servingOptions(food.serving_unit, food.servings);
  if (label === null || amount === null || !(amount > 0)) {
    // From before servings were kept: the quantity in the food's base unit.
    const base = options.find((o) => !o.named && o.base_amount === 1)!;
    return { option: base, amount: quantity };
  }
  const base_amount = quantity / amount;
  const known = options.find((o) => o.label === label && same(o.base_amount, base_amount));
  if (known) return { option: known, amount };
  // One of the base unit itself is how an old unit of the food's own ("bar") was logged.
  if (same(base_amount, 1) || isStandard(label, base_amount)) return null;
  // A serving that has changed since keeps the size it was logged at.
  return { option: { label, base_amount, named: true }, amount };
}

/** What to start from again: as it was logged, or the food's default when that no longer fits it. */
export function servingOf(food: Measurable, entry: Logged): Measured {
  const logged = loggedServing(food, entry);
  if (logged) return logged;
  const option = servingOptions(food.serving_unit, food.servings)[0]!;
  return { option, amount: defaultAmount(option, food.serving_qty) };
}

/** Foods with the amounts they were last logged at, latest first: one row for each food and amount. */
export function recentFoods(data: MacroData, limit = 20): RecentFood[] {
  const last = max(log_entries.created_at);
  const rows = data.db
    .select({
      food_id: log_entries.food_id,
      serving_label: log_entries.serving_label,
      serving_amount: log_entries.serving_amount,
      quantity: log_entries.quantity,
      last,
    })
    .from(log_entries)
    .where(
      and(
        isNotNull(log_entries.food_id),
        sql`${log_entries.quantity} > 0`,
        sql`(${log_entries.food_id} in (select id from foods where coalesce(archived, 0) = 0)
          or ${log_entries.food_id} in (select id from reference_foods))`,
      ),
    )
    .groupBy(
      log_entries.food_id,
      log_entries.serving_label,
      sql`round(${log_entries.serving_amount}, 3)`,
      sql`round(${log_entries.quantity}, 3)`,
    )
    .orderBy(desc(last))
    .limit(limit)
    .all();
  const found = new Map(
    foodsById(
      data,
      rows.map((r) => r.food_id!),
    ).map((f) => [f.id, f]),
  );
  return rows.flatMap((r) => {
    const food = found.get(r.food_id!);
    if (!food || food.archived) return [];
    const logged = loggedServing(food, r);
    if (!logged) return [];
    const { option, amount } = logged;
    return [{ key: `${food.id}/${option.label}/${amount}/${r.quantity}`, food, option, amount }];
  });
}

// ── rows, for writing ──

export const ownFoodRow = (data: MacroData, id: string): SyncRow<'foods'> | undefined =>
  data.db.select().from(foods).where(eq(foods.id, id)).get();

/** For the `nutrients` column: JSON text, or null when there are none. */
export const nutrientsText = (n: Nutrients | undefined): string | null =>
  n && Object.keys(n).length > 0 ? JSON.stringify(n) : null;
