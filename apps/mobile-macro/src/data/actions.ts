import type { LocalWrite } from '@macrotracker/mobile-core/sync';
import {
  barcodeForms,
  engine,
  foodMacros,
  type history,
  HM,
  mealForTime,
  plan as planRules,
  recipeMacros,
  sumMacros,
  type NamedServing,
  type PhotoPose,
  type SYNCED_META_KEYS,
  type SyncRow,
  type SyncTable,
  type units,
} from '@macrotracker/shared';
import { asc, eq } from 'drizzle-orm';
import { food_servings, log_entries, reference_stars, user_profile } from '../db/schema';
import { OFFERED_POSES } from '../photos/poses';
import { type DiaryHours, validHours, writePref } from '../prefs/prefs';
import { defaultTime, entryTime, localDate } from '../time';
import { editedFood, sameUnit } from './food-edits';
import { foodByBarcode, foodById, foodsById, nutrientsText, ownFoodRow } from './foods';
import type { MacroData } from './macro-data';
import { checkAmount, checkMacros } from './pick';
import { planRows } from './plan';
import { checkSynced } from './plan-actions';
import { recipeItemRows, recipeRow, recipesById } from './recipes';
import type { DeletedEntry, EntryChange, Food, FoodInput, PickedItem, RecipeInput } from './types';

/*
 * Every change to the local data. Each is one transaction: all of it is saved,
 * or none. Reading and writing happen without waiting in between, so a pull
 * can't slip in. Each reads the whole row and writes the whole row back, so a
 * column this screen doesn't show is never lost.
 */

type Write = LocalWrite<SyncTable>;
const upsert = <T extends SyncTable>(table: T, row: SyncRow<T>): Write => ({ table, op: 'upsert', row });
const remove = (table: SyncTable, id: string): Write => ({ table, op: 'delete', id });

/** Cut to what a synced row may hold, without splitting an emoji: the server would refuse the row. */
const clip = (s: string, max: number) => s.slice(0, max).replace(/[\ud800-\udbff]$/, '');
const textOrNull = (s: string | null | undefined, max: number) => clip((s ?? '').trim(), max) || null;

function checkTime(time: string): void {
  if (!HM.test(time)) throw new Error(`Not a time: ${time}`);
}
/** Throws unless it's a date on the calendar. */
function checkDate(date: string): void {
  if (engine.fromDay(engine.toDay(date)) !== date) throw new Error(`Not a date: ${date}`);
}

export interface LogWhen {
  /** `YYYY-MM-DD`; left out, the local date at this moment. */
  date?: string;
  /** `HH:mm`; left out, now when the date is today, else midday. */
  time?: string;
}

// ── diary ──

/**
 * Logs everything picked, at one time, in one transaction. Returns the new
 * entries' ids. Foods from Open Food Facts are saved with them (`productSaver`).
 */
export async function logFoods(
  data: MacroData,
  items: readonly PickedItem[],
  when: LogWhen = {},
): Promise<string[]> {
  if (items.length === 0) return [];
  const now = data.now();
  const date = when.date ?? localDate(now);
  const time = when.time ?? defaultTime(date, now);
  checkDate(date);
  checkTime(time);
  const writes: Write[] = [];
  const ids: string[] = [];
  const products = productSaver(data);
  items.forEach((item, i) => {
    if (item.kind === 'quick') checkMacros(item);
    else checkAmount(item.quantity);
    const foodId = item.save ? products.idOf(item.save) : item.food_id;
    const id = data.uuid();
    ids.push(id);
    writes.push(
      upsert('log_entries', {
        id,
        local_date: date,
        meal: mealForTime(time),
        food_id: foodId,
        recipe_id: item.recipe_id,
        quantity: item.quantity,
        kcal: item.kcal,
        protein_g: item.protein_g,
        carb_g: item.carb_g,
        fat_g: item.fat_g,
        health_uuid: null,
        // A millisecond apart, so they stay in the order they were picked.
        created_at: new Date(now.getTime() + i).toISOString(),
        logged_time: time,
        serving_label: item.serving_label === null ? null : clip(item.serving_label, 100),
        serving_amount: item.serving_amount,
      }),
    );
  });
  await data.write([...products.writes, ...writes]);
  return ids;
}

const entryRow = (data: MacroData, id: string) =>
  data.db.select().from(log_entries).where(eq(log_entries.id, id)).get();

/**
 * Changes a diary entry. Its time or day alone never touches the amount or the
 * macros. A new amount scales the entry's own saved macros, so it doesn't
 * matter if the food has changed since or isn't on this phone. False when the
 * entry is gone (deleted on another device).
 */
export async function updateEntry(data: MacroData, id: string, change: EntryChange): Promise<boolean> {
  const row = entryRow(data, id);
  if (!row) return false;
  const next = { ...row };
  if (change.date !== undefined) {
    checkDate(change.date);
    next.local_date = change.date;
    // An old entry's time came from the day it was made on: keep it on the new day.
    if (change.date !== row.local_date) next.logged_time = entryTime(row);
  }
  if (change.time !== undefined) {
    checkTime(change.time);
    next.logged_time = change.time;
    next.meal = mealForTime(change.time);
  }
  const quick = row.food_id === null && row.recipe_id === null;
  if (change.amount !== undefined) {
    if (quick) throw new Error('A quick add has no amount.');
    checkAmount(change.amount);
    const before = row.serving_amount ?? row.quantity;
    if (change.amount !== before) Object.assign(next, scaled(data, row, change.amount));
  }
  if (change.macros !== undefined) {
    if (!quick) throw new Error('Only a quick add’s macros can be typed.');
    checkMacros(change.macros);
    const { kcal, protein_g, carb_g, fat_g } = change.macros;
    Object.assign(next, { kcal, protein_g, carb_g, fat_g });
  }
  if ((Object.keys(row) as (keyof typeof row)[]).every((k) => row[k] === next[k])) return true;
  // `health_uuid` stays: the current app removes its old Apple Health record only for edits made
  // in it, so without the marker it would send this meal a second time.
  await data.write([upsert('log_entries', next)]);
  return true;
}

function scaled(
  data: MacroData,
  row: SyncRow<'log_entries'>,
  amount: number,
): Partial<SyncRow<'log_entries'>> {
  const before = row.serving_amount ?? row.quantity;
  const kept = row.serving_amount === null ? {} : { serving_amount: amount };
  if (before > 0 && row.quantity > 0) {
    const f = amount / before;
    return {
      ...kept,
      quantity: row.quantity * f,
      kcal: row.kcal * f,
      protein_g: row.protein_g * f,
      carb_g: row.carb_g * f,
      fat_g: row.fat_g * f,
    };
  }
  // Logged as 0 of something, so there's nothing to scale: only the food or recipe itself can say.
  const recipe = row.recipe_id === null ? undefined : recipesById(data).get(row.recipe_id);
  if (recipe) return { ...kept, quantity: amount, ...recipeMacros(recipe, amount) };
  const food = row.food_id === null ? null : foodById(data, row.food_id);
  if (!food || !(food.serving_qty > 0)) {
    throw new Error('This entry was logged as 0, and its food isn’t on this phone.');
  }
  const size = food.servings.find((s) => s.label === row.serving_label)?.base_amount ?? 1;
  return { ...kept, quantity: amount * size, ...foodMacros(food, amount * size) };
}

/** Deletes an entry and returns it for `restoreEntry`; null when it was already gone. */
export async function deleteEntry(data: MacroData, id: string): Promise<DeletedEntry | null> {
  const row = entryRow(data, id);
  if (!row) return null;
  await data.write([remove('log_entries', id)]);
  return row;
}

/** Undo: the entry again, exactly as it was. */
export async function restoreEntry(data: MacroData, entry: DeletedEntry): Promise<void> {
  await data.write([upsert('log_entries', entry)]);
}

/** What an account setting may hold (`SYNCED_META_KEYS`), in characters. */
const META_MAX = 8000;

/**
 * Adds another app's history: a quick add at noon for each day, named after
 * `source` (the app's name), and the weigh-ins. A day that has food or a
 * weigh-in by now is skipped, so nothing is added twice. The `leaveOut` days
 * added don't count in the estimate. Returns how many were added.
 */
export async function importHistory(
  data: MacroData,
  plan: history.HistoryPlan,
  source: string,
  leaveOut: readonly string[],
): Promise<{ days: number; weights: number }> {
  checkSynced(data);
  const { intakes, weights: weighed, partialDays } = planRows(data);
  const days = plan.days.filter((d) => !(d.date in intakes));
  const weights = plan.weights.filter((w) => !(w.date in weighed));
  const time = '12:00';
  const noon = (date: string) => new Date(`${date}T${time}:00`).toISOString();
  const writes: Write[] = [
    ...days.map(({ date, kcal, protein_g, carb_g, fat_g }) =>
      upsert('log_entries', {
        id: data.uuid(),
        local_date: date,
        meal: mealForTime(time),
        food_id: null,
        recipe_id: null,
        quantity: 1,
        kcal,
        protein_g,
        carb_g,
        fat_g,
        health_uuid: null,
        created_at: noon(date),
        logged_time: time,
        serving_label: clip(`Imported from ${source}`, 100),
        serving_amount: null,
      }),
    ),
    ...weights.map(({ date, kg }) =>
      upsert('weight_entries', {
        id: data.uuid(),
        local_date: date,
        weight_kg: kg,
        source: 'import',
        health_uuid: null,
        created_at: noon(date),
      }),
    ),
  ];
  const added = new Set(days.map((d) => d.date));
  const left = leaveOut.filter((date) => added.has(date));
  if (left.length > 0) {
    const value = planRules.partialDaysText(new Set([...partialDays, ...left]));
    if (value.length > META_MAX) throw new Error('That’s too many days to leave out. Choose fewer.');
    writes.push(upsert('app_meta', { key: 'partial_days', value }));
  }
  if (writes.length > 0) await data.write(writes);
  return { days: days.length, weights: weights.length };
}

// ── foods ──

/**
 * Saves products from Open Food Facts together with what uses them, each once:
 * one already saved under the same barcode is used instead, if it counts in
 * the same unit: 40 g of one that counts in bars would be 40 bars.
 */
function productSaver(data: MacroData) {
  const ids = new Map<string, string>(); // barcode and unit → id, for the same product twice
  const made = new Map<string, FoodInput>();
  const writes: Write[] = [];
  const idOf = (product: FoodInput): string => {
    const code = product.barcode ?? null;
    const unit = product.serving_unit;
    const known = code === null ? '' : [...barcodeForms(code).sort(), unit].join();
    const old = code === null ? undefined : (ids.get(known) ?? foodByBarcode(data, code, unit)?.id);
    if (old !== undefined) return old;
    const id = data.uuid();
    writes.push(...foodWrites(data, id, { source: 'off', ...product }));
    made.set(id, product);
    if (code !== null) ids.set(known, id);
    return id;
  };
  return { idOf, made, writes };
}

function foodWrites(data: MacroData, id: string, f: FoodInput): Write[] {
  const before = ownFoodRow(data, id);
  const name = clip(f.name.trim(), 300);
  if (name === '') throw new Error('Enter a name.');
  if (!(f.serving_qty > 0)) throw new Error('The serving size must be more than 0.');
  // Diary entries, recipes and named servings hold amounts in it: 40 g would become 40 bars.
  if (before && !sameUnit(before.serving_unit, f.serving_unit)) {
    throw new Error('A saved food’s unit can’t change. Make a new food for another unit.');
  }
  const row: SyncRow<'foods'> = {
    id,
    name,
    brand: textOrNull(f.brand, 200),
    barcode: textOrNull(f.barcode, 64),
    serving_qty: f.serving_qty,
    serving_unit: clip(f.serving_unit.trim(), 32) || 'g',
    kcal_per_serving: f.kcal_per_serving,
    protein_g: f.protein_g,
    carb_g: f.carb_g,
    fat_g: f.fat_g,
    fiber_g: f.fiber_g ?? null,
    saturated_fat_g: f.saturated_fat_g ?? null,
    trans_fat_g: f.trans_fat_g ?? null,
    cholesterol_mg: f.cholesterol_mg ?? null,
    sodium_mg: f.sodium_mg ?? null,
    sugar_g: f.sugar_g ?? null,
    source: before?.source ?? f.source ?? 'custom',
    is_favorite: before?.is_favorite ?? 0,
    archived: before?.archived ?? 0,
    nutrients: nutrientsText(f.nutrients),
  };
  return [upsert('foods', row), ...servingWrites(data, id, f.servings ?? [])];
}

/** The food's named servings, replaced: one whose name stays keeps its row. */
function servingWrites(data: MacroData, foodId: string, servings: readonly NamedServing[]): Write[] {
  const before = data.db
    .select()
    .from(food_servings)
    .where(eq(food_servings.food_id, foodId))
    .orderBy(asc(food_servings.sort_order))
    .all();
  const writes: Write[] = [];
  servings.forEach(({ label, base_amount }, sort_order) => {
    const name = clip(label.trim(), 100);
    if (name === '') throw new Error('Enter a name for the serving.');
    if (!(base_amount > 0)) throw new Error('A serving’s amount must be more than 0.');
    const at = before.findIndex((s) => s.label === name);
    const old = at === -1 ? undefined : before.splice(at, 1)[0];
    if (old && old.base_amount === base_amount && old.sort_order === sort_order) return;
    const id = old?.id ?? data.uuid();
    writes.push(upsert('food_servings', { id, food_id: foodId, label: name, base_amount, sort_order }));
  });
  return [...writes, ...before.map((s) => remove('food_servings', s.id))];
}

/**
 * Makes a food, or with `id` replaces what an own one says. With `opened`, the
 * food as its form opened, only what differs from that is changed, so what
 * synced meanwhile stays. Returns its id.
 */
export async function saveFood(
  data: MacroData,
  food: FoodInput,
  id?: string,
  opened?: Food,
): Promise<string> {
  if (id !== undefined && !ownFoodRow(data, id)) throw new Error('This food can’t be edited.');
  const foodId = id ?? data.uuid();
  const now = id !== undefined && opened ? foodById(data, id) : null;
  await data.write(foodWrites(data, foodId, now ? editedFood(opened!, food, now) : food));
  return foodId;
}

/** Hides an own food from every list (past entries keep its name), or brings it back. */
export async function archiveFood(data: MacroData, id: string, archived = true): Promise<void> {
  const row = ownFoodRow(data, id);
  if (!row) throw new Error('This food can’t be deleted.');
  await data.write([upsert('foods', { ...row, archived: archived ? 1 : 0 })]);
}

/** Stars a food or takes its star away; a reference food's star stays on this phone. Returns whether it's starred now. */
export async function toggleFavorite(data: MacroData, id: string): Promise<boolean> {
  const row = ownFoodRow(data, id);
  if (row) {
    const on = row.is_favorite === 0;
    await data.write([upsert('foods', { ...row, is_favorite: on ? 1 : 0 })]);
    return on;
  }
  const gone = data.db
    .delete(reference_stars)
    .where(eq(reference_stars.food_id, id))
    .returning({ id: reference_stars.food_id })
    .all();
  if (gone.length === 0) data.db.insert(reference_stars).values({ food_id: id }).run();
  data.changed(['reference_stars']);
  return gone.length === 0;
}

// ── recipes ──

/**
 * Makes a recipe, or with `id` changes one. Its totals are its ingredients'
 * added up now, as the current app does; without `items` they stay as they
 * are. Products from Open Food Facts in it are saved with it. Returns its id.
 */
export async function saveRecipe(data: MacroData, input: RecipeInput, id?: string): Promise<string> {
  const before = id === undefined ? undefined : recipeRow(data, id);
  if (id !== undefined && !before) throw new Error('This recipe was deleted.');
  const name = clip(input.name.trim(), 300);
  if (name === '') throw new Error('Enter a name.');
  if (!Number.isFinite(input.servings) || input.servings <= 0) {
    throw new Error('Servings must be more than 0.');
  }
  if (!before && !input.items?.length) throw new Error('Add an ingredient.');
  if (input.items?.length === 0) throw new Error('Add an ingredient.');
  const products = productSaver(data);
  const items = input.items?.map(({ food_id, quantity, save }) => ({
    food_id: save ? products.idOf(save) : food_id,
    quantity,
  }));
  const recipeId = id ?? data.uuid();
  const row: SyncRow<'recipes'> = {
    ...(before ?? { created_at: data.now().toISOString(), archived: 0 }),
    id: recipeId,
    name,
    servings: input.servings,
    ...(items ? recipeTotals(data, items, products.made) : totalsOf(before!)),
  };
  await data.write([
    ...products.writes,
    upsert('recipes', row),
    ...(items ? itemWrites(data, recipeId, items) : []),
  ]);
  return recipeId;
}

type Totals = Pick<
  SyncRow<'recipes'>,
  'total_kcal' | 'total_protein_g' | 'total_carb_g' | 'total_fat_g' | 'total_weight_g'
>;
const totalsOf = (r: Totals): Totals => ({
  total_kcal: r.total_kcal,
  total_protein_g: r.total_protein_g,
  total_carb_g: r.total_carb_g,
  total_fat_g: r.total_fat_g,
  total_weight_g: r.total_weight_g,
});

type Items = readonly { food_id: string; quantity: number }[];

/** The ingredients' macros added up, and the weight of those measured in grams. `made`: foods saved with it. */
function recipeTotals(data: MacroData, items: Items, made: ReadonlyMap<string, FoodInput>): Totals {
  const foods = new Map<string, Food | FoodInput>(made);
  for (const f of foodsById(
    data,
    items.map((i) => i.food_id),
  )) {
    foods.set(f.id, f);
  }
  let grams = 0;
  const sum = sumMacros(
    items.map(({ food_id, quantity }) => {
      checkAmount(quantity);
      const food = foods.get(food_id);
      if (!food) throw new Error('One of the ingredients isn’t on this phone.');
      if (!(food.serving_qty > 0)) throw new Error(`${food.name} has no serving size.`);
      if (food.serving_unit.toLowerCase() === 'g') grams += quantity;
      return foodMacros(food, quantity);
    }),
  );
  return {
    total_kcal: sum.kcal,
    total_protein_g: sum.protein_g,
    total_carb_g: sum.carb_g,
    total_fat_g: sum.fat_g,
    total_weight_g: grams > 0 ? grams : null,
  };
}

/** The recipe's ingredients, replaced: rows of foods that stay are kept. A food may be in it twice. */
function itemWrites(data: MacroData, recipeId: string, items: Items): Write[] {
  const before = recipeItemRows(data, recipeId);
  const writes = items.flatMap(({ food_id, quantity }) => {
    const at = before.findIndex((r) => r.food_id === food_id);
    const old = at === -1 ? undefined : before.splice(at, 1)[0];
    if (old?.quantity === quantity) return [];
    return [upsert('recipe_items', { id: old?.id ?? data.uuid(), recipe_id: recipeId, food_id, quantity })];
  });
  return [...writes, ...before.map((r) => remove('recipe_items', r.id))];
}

/** Hides a recipe (past entries keep its name), or brings it back. */
export async function archiveRecipe(data: MacroData, id: string, archived = true): Promise<void> {
  const row = recipeRow(data, id);
  if (!row) throw new Error('This recipe was deleted.');
  await data.write([upsert('recipes', { ...row, archived: archived ? 1 : 0 })]);
}

// ── settings ──

/** An account setting that syncs (`SYNCED_META_KEYS`). */
export async function setMeta(
  data: MacroData,
  key: (typeof SYNCED_META_KEYS)[number],
  value: string,
): Promise<void> {
  await data.write([upsert('app_meta', { key, value })]);
}

/** The units the account sees, which are part of its profile; it needs one first. */
export async function setUnits(
  data: MacroData,
  { mass, energy }: { mass?: units.UnitMass; energy?: units.UnitEnergy },
): Promise<void> {
  const row = data.db.select().from(user_profile).where(eq(user_profile.id, 'me')).get();
  if (!row) throw new Error('This account has no profile yet.');
  const next = { ...row, unit_mass: mass ?? row.unit_mass, unit_energy: energy ?? row.unit_energy };
  await data.write([upsert('user_profile', next)]);
}

/** Which hours the diary always shows, on this phone. */
export async function setDiaryHours(data: MacroData, hours: DiaryHours): Promise<void> {
  if (!validHours(hours)) throw new Error('The last hour must be after the first.');
  writePref(data.db, 'diary_hours', hours);
  data.changed(['prefs']);
}

/** The poses new photos are offered on this phone; one at least. */
export async function setPhotoPoses(data: MacroData, poses: readonly PhotoPose[]): Promise<void> {
  const chosen = OFFERED_POSES.filter((p) => poses.includes(p));
  if (chosen.length === 0) throw new Error('Keep at least one pose.');
  writePref(data.db, 'photo_poses', chosen);
  data.changed(['prefs']);
}
