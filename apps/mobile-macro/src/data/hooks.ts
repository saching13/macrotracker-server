import type { PhotoPose, SYNCED_META_KEYS, SyncRow } from '@macrotracker/shared';
import { eq } from 'drizzle-orm';
import { type DependencyList, useCallback, useDeferredValue, useMemo, useSyncExternalStore } from 'react';
import { app_meta, user_profile } from '../db/schema';
import { OFFERED_POSES } from '../photos/poses';
import { DEFAULT_DIARY_HOURS, type DiaryHours, readPref, validHours } from '../prefs/prefs';
import { DAY_TABLES, WEEK_TABLES, diaryDay, diaryWeek, entryById, targetsOn } from './diary';
import {
  FOOD_TABLES,
  type FoodSearch,
  deletedPicks,
  favoriteFoods,
  foodByBarcode,
  foodById,
  myFoods,
  ownBarcodes,
  recentFoods,
  searchFoods,
} from './foods';
import type { LocalTable, MacroData } from './macro-data';
import { useMacroData } from './provider';
import { lastServings, listRecipes, recipeById } from './recipes';
import type {
  DayTargets,
  DiaryDay,
  DiaryEntry,
  DiaryWeekDay,
  Food,
  PickedItem,
  Recipe,
  RecipeDetail,
  RecentFood,
} from './types';

/*
 * The local data, live: each hook reads again when the tables it uses change,
 * from an edit here or from sync. Null means the data isn't open yet
 * (`useDataState` says why), not that there's none.
 */

const none = () => () => undefined;

export function useLive<R>(
  tables: readonly LocalTable[],
  read: (data: MacroData) => R,
  deps: DependencyList = [],
): R | null {
  const data = useMacroData();
  const getVersion = useCallback(() => data?.version(tables) ?? 0, [data, tables]);
  const version = useSyncExternalStore(data?.subscribe ?? none, getVersion);
  // `read` is new each render; `deps` is what it uses.
  return useMemo(() => (data ? read(data) : null), [data, version, ...deps]);
}

/** A day: its entries by time, totals and targets. */
export const useDiaryDay = (date: string): DiaryDay | null =>
  useLive(DAY_TABLES, (d) => diaryDay(d, date), [date]);

/** Monday to Sunday of the week `date` is in. */
export const useDiaryWeek = (date: string): DiaryWeekDay[] | null =>
  useLive(WEEK_TABLES, (d) => diaryWeek(d, date), [date]);

/** One diary entry; `undefined` when it's gone. */
export const useDiaryEntry = (id: string): DiaryEntry | null | undefined =>
  useLive(DAY_TABLES, (d) => entryById(d, id) ?? undefined, [id]);

const TARGETS = ['targets'] as const;
/** The day's targets; null also when there are none yet. */
export const useTargets = (date: string): DayTargets | null =>
  useLive(TARGETS, (d) => targetsOn(d, date), [date]);

const OWN_FOODS = ['foods', 'food_servings'] as const;
/** My Foods, by name. */
export const useFoods = (): Food[] | null => useLive(OWN_FOODS, myFoods);

/** One food, own (hidden too) or reference; `undefined` when it isn't on this phone. */
export const useFood = (id: string): Food | null | undefined =>
  useLive(FOOD_TABLES, (d) => foodById(d, id) ?? undefined, [id]);

/** The own food with this barcode, whichever form the scanner gave; `undefined` when there's none. */
export const useFoodByBarcode = (code: string): Food | null | undefined =>
  useLive(OWN_FOODS, (d) => foodByBarcode(d, code) ?? undefined, [code]);

/** The barcodes own foods have, in every form; not hidden ones'. */
export const useOwnBarcodes = (): ReadonlySet<string> | null => useLive(OWN_FOODS, ownBarcodes);

/** Own and reference foods matching `q`. While typing goes on, the last results stay. */
export function useFoodSearch(q: string): FoodSearch | null {
  const settled = useDeferredValue(q);
  return useLive(FOOD_TABLES, (d) => searchFoods(d, settled), [settled]);
}

const RECENT = ['log_entries', ...FOOD_TABLES] as const;
/** Foods at the amounts they were last logged with, latest first. */
export const useRecentFoods = (limit = 20): RecentFood[] | null =>
  useLive(RECENT, (d) => recentFoods(d, limit), [limit]);

/** Starred foods, own and reference, by name. */
export const useFavorites = (): Food[] | null => useLive(FOOD_TABLES, favoriteFoods);

const RECIPES = ['recipes'] as const;
/** Newest first. */
export const useRecipes = (): Recipe[] | null => useLive(RECIPES, listRecipes);

const PICKED = ['foods', 'recipes'] as const;
/** Those of the picked things whose food or recipe has been deleted since. */
export const useDeletedPicks = (items: readonly PickedItem[]): ReadonlySet<PickedItem> | null =>
  useLive(PICKED, (d) => deletedPicks(d, items), [items]);

const LOGGED = ['log_entries'] as const;
/** By recipe, how many servings it was last logged with. */
export const useLastServings = (): ReadonlyMap<string, number> | null => useLive(LOGGED, lastServings);

const RECIPE = ['recipes', 'recipe_items', ...FOOD_TABLES] as const;
/** A recipe (hidden too) with its ingredients; `undefined` when it isn't on this phone. */
export const useRecipe = (id: string): RecipeDetail | null | undefined =>
  useLive(RECIPE, (d) => recipeById(d, id) ?? undefined, [id]);

const PROFILE = ['user_profile'] as const;
/** The account's profile and units; `undefined` when it has none yet. */
export const useProfile = (): SyncRow<'user_profile'> | null | undefined =>
  useLive(PROFILE, (d) => d.db.select().from(user_profile).where(eq(user_profile.id, 'me')).get());

const META = ['app_meta'] as const;
/** An account setting's saved text, such as `food_regions`; `undefined` when it isn't set. */
export const useMeta = (key: (typeof SYNCED_META_KEYS)[number]): string | null | undefined =>
  useLive(META, (d) => d.db.select().from(app_meta).where(eq(app_meta.key, key)).get()?.value, [key]);

const PREFS = ['prefs'] as const;
/** The hours the diary always shows on this phone. */
export function useDiaryHours(): DiaryHours {
  const saved = useLive(PREFS, (d) => readPref(d.db, 'diary_hours'));
  return validHours(saved) ? saved : DEFAULT_DIARY_HOURS;
}

/** The poses new photos are offered on this phone, front first: all of them until someone chooses. */
export function usePhotoPoses(): readonly PhotoPose[] {
  const saved = useLive(PREFS, (d) => readPref(d.db, 'photo_poses'));
  return useMemo(() => {
    const chosen = OFFERED_POSES.filter((p) => Array.isArray(saved) && saved.includes(p));
    return chosen.length > 0 ? chosen : OFFERED_POSES;
  }, [saved]);
}
