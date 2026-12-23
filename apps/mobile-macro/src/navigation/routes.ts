import { useLocalSearchParams } from 'expo-router';
import type { FoodInput } from '../data/types';
import type { LogParams } from '../log/diary-date';

/*
 * Every address in the app that takes params, in one place: `routes.…` makes
 * what `router.push` wants, and the hooks read it back typed.
 */

type Params = Record<string, string>;
/** Params left out are left out of the address too. */
const params = (p: Record<string, string | undefined>): Params =>
  Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => e[1] !== undefined));

/** What Amount is for: something to add to the basket, or an entry already in the diary. */
export type AmountOf =
  | {
      food: string;
      /** Start with this serving (its label) and amount, as in Recent. */
      serving?: string;
      amount?: number;
    }
  | { recipe: string; amount?: number }
  /** From Open Food Facts, not saved yet. */
  | { product: FoodInput }
  /** A picked item, by its `key` in the basket. */
  | { picked: string }
  /** A diary entry. */
  | { entry: string };

export const routes = {
  /** `useDiaryDate().logParams()` gives the params. */
  logFood: (log: LogParams = {}) => ({ pathname: '/log-food' as const, params: params(log) }),
  amount(of: AmountOf, log: LogParams = {}) {
    const what: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(of) as [string, unknown][]) {
      if (v !== undefined) what[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
    }
    return { pathname: '/amount' as const, params: params({ ...log, ...what }) };
  },
  /** With `entry`, edits a quick add already in the diary. */
  quickAdd: (log: LogParams = {}, entry?: string) => ({
    pathname: '/quick-add' as const,
    params: params({ ...log, entry }),
  }),
  barcode: (log: LogParams = {}) => ({ pathname: '/barcode' as const, params: params(log) }),
  /** `barcode` and `name` are filled in, from a code that wasn't found or a search that found nothing. */
  newFood: (start: { barcode?: string; name?: string } = {}) => ({
    pathname: '/foods/[id]/edit' as const,
    params: params({ id: 'new', ...start }),
  }),
  editFood: (id: string) => ({ pathname: '/foods/[id]/edit' as const, params: { id } }),
  newRecipe: () => ({ pathname: '/recipes/[id]/edit' as const, params: { id: 'new' } }),
  editRecipe: (id: string) => ({ pathname: '/recipes/[id]/edit' as const, params: { id } }),
};

/** The day and time the screen logs to, as `logFoods` and `basket.log` take them. */
export function useLogParams(): LogParams {
  const { date, time } = useLocalSearchParams<{ date?: string; time?: string }>();
  return { ...(date ? { date } : {}), ...(time ? { time } : {}) };
}

/** Null when the address says nothing usable. */
export function useAmountOf(): AmountOf | null {
  const p = useLocalSearchParams<Params>();
  const amount = Number(p.amount) > 0 ? { amount: Number(p.amount) } : {};
  if (p.food) return { food: p.food, ...(p.serving ? { serving: p.serving } : {}), ...amount };
  if (p.recipe) return { recipe: p.recipe, ...amount };
  if (p.entry) return { entry: p.entry };
  if (p.picked) return { picked: p.picked };
  try {
    return p.product ? { product: JSON.parse(p.product) as FoodInput } : null;
  } catch {
    return null;
  }
}

/** The id in the address of an editor; null for a new one. */
export function useEditedId(): string | null {
  const { id } = useLocalSearchParams<{ id: string }>();
  return !id || id === 'new' ? null : id;
}
