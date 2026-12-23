import { addDays, engine, sumMacros, weekStartOf } from '@macrotracker/shared';
import { and, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import { app_meta, log_entries, targets } from '../db/schema';
import { entryTime } from '../time';
import { FOOD_TABLES, foodsById } from './foods';
import type { LocalTable, MacroData } from './macro-data';
import { recipesById } from './recipes';
import type { DayTargets, DiaryDay, DiaryEntry, DiaryWeekDay } from './types';

/* Reading the diary. */

export const DAY_TABLES = [
  'log_entries',
  'targets',
  'recipes',
  'app_meta',
  ...FOOD_TABLES,
] as const satisfies readonly LocalTable[];
export const WEEK_TABLES = ['log_entries', 'targets', 'app_meta'] as const satisfies readonly LocalTable[];

/**
 * The targets a day is measured against, as the server reads them: the latest
 * that had begun, for every day or for this weekday.
 */
export function targetsOn(data: MacroData, date: string): DayTargets | null {
  const weekday = engine.weekdayOf(engine.toDay(date));
  const row = data.db
    .select()
    .from(targets)
    .where(and(lte(targets.effective_date, date), or(isNull(targets.weekday), eq(targets.weekday, weekday))))
    .orderBy(desc(targets.effective_date), desc(targets.generated_at))
    .limit(1)
    .get();
  if (!row) return null;
  const { kcal, protein_g, carb_g, fat_g, effective_date } = row;
  return { kcal, protein_g, carb_g, fat_g, effective_date, weekday: row.weekday };
}

/** Days marked as not fully logged. */
const partialDays = (data: MacroData): ReadonlySet<string> =>
  data.cached('partial-days', ['app_meta'], () => {
    const row = data.db.select().from(app_meta).where(eq(app_meta.key, 'partial_days')).get();
    try {
      const days = JSON.parse(row?.value ?? '[]') as unknown;
      return new Set(Array.isArray(days) ? days.filter((d): d is string => typeof d === 'string') : []);
    } catch {
      return new Set<string>(); // malformed: none
    }
  });

export function entriesOn(data: MacroData, date: string): DiaryEntry[] {
  const rows = data.db.select().from(log_entries).where(eq(log_entries.local_date, date)).all();
  const recipes = recipesById(data);
  const foods = new Map(
    foodsById(
      data,
      rows.flatMap((r) => r.food_id ?? []),
    ).map((f) => [f.id, f]),
  );
  return rows
    .map((r): DiaryEntry => {
      const food = r.food_id === null ? undefined : foods.get(r.food_id);
      const recipe = r.recipe_id === null ? undefined : recipes.get(r.recipe_id);
      const kind = r.food_id !== null ? 'food' : r.recipe_id !== null ? 'recipe' : 'quick';
      const missing = kind !== 'quick' && !food && !recipe;
      const unit = r.serving_label ?? (kind === 'recipe' ? 'serving' : (food?.serving_unit ?? null));
      return {
        id: r.id,
        date: r.local_date,
        time: entryTime(r),
        kind,
        food_id: r.food_id,
        recipe_id: r.recipe_id,
        name:
          food?.name ??
          recipe?.name ??
          (kind === 'quick'
            ? // An import's days say where they came from.
              r.serving_label?.trim() || 'Quick Add'
            : kind === 'recipe'
              ? 'Unknown Recipe'
              : data.loadingFoods
                ? 'Loading…'
                : 'Unknown Food'),
        missing,
        amount: kind === 'quick' ? null : (r.serving_amount ?? r.quantity),
        unit: kind === 'quick' ? null : unit,
        quantity: r.quantity,
        kcal: r.kcal,
        protein_g: r.protein_g,
        carb_g: r.carb_g,
        fat_g: r.fat_g,
        created_at: r.created_at,
      };
    })
    .sort((a, b) => compare(a.time, b.time) || compare(a.created_at, b.created_at) || compare(a.id, b.id));
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One entry; null when it's gone. */
export function entryById(data: MacroData, id: string): DiaryEntry | null {
  const row = data.db
    .select({ date: log_entries.local_date })
    .from(log_entries)
    .where(eq(log_entries.id, id))
    .get();
  return (row && entriesOn(data, row.date).find((e) => e.id === id)) ?? null;
}

export function diaryDay(data: MacroData, date: string): DiaryDay {
  const entries = entriesOn(data, date);
  return {
    date,
    entries,
    totals: sumMacros(entries),
    targets: targetsOn(data, date),
    partial: partialDays(data).has(date),
  };
}

/** Monday to Sunday, the week `date` is in. */
export function diaryWeek(data: MacroData, date: string): DiaryWeekDay[] {
  const monday = weekStartOf(date, 'mon');
  const rows = data.db
    .select()
    .from(log_entries)
    .where(and(gte(log_entries.local_date, monday), lte(log_entries.local_date, addDays(monday, 6))))
    .all();
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    const logged = rows.filter((r) => r.local_date === day);
    const totals = sumMacros(logged);
    const goal = targetsOn(data, day);
    return {
      date: day,
      totals,
      targets: goal,
      entries: logged.length,
      progress: goal && goal.kcal > 0 ? totals.kcal / goal.kcal : null,
      partial: partialDays(data).has(day),
    };
  });
}
