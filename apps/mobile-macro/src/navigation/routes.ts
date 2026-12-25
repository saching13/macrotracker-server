import type { PhotoPose, Picked } from '@macrotracker/mobile-photos';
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

/** Whether the goal or program flow makes a new one or changes the one in progress. */
export type FlowMode = 'new' | 'edit';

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
  /** With `entry`, edits a quick add already in the diary; with `picked`, one in the basket (its `key`). */
  quickAdd: (log: LogParams = {}, entry?: string, picked?: string) => ({
    pathname: '/quick-add' as const,
    params: params({ ...log, entry, picked }),
  }),
  /** The foods picked in Log Food. */
  picked: (log: LogParams = {}) => ({ pathname: '/picked' as const, params: params(log) }),
  barcode: (log: LogParams = {}) => ({ pathname: '/barcode' as const, params: params(log) }),
  /**
   * `barcode` and `name` are filled in, from a code that wasn't found or a search that found nothing.
   * `found` is the rest of what an incomplete label says; `useNewFoodStart` reads all of it.
   */
  newFood: ({
    found,
    ...start
  }: { barcode?: string; name?: string; found?: Partial<FoodInput> | null } = {}) => ({
    pathname: '/foods/[id]/edit' as const,
    params: params({ id: 'new', ...start, found: found ? JSON.stringify(found) : undefined }),
  }),
  editFood: (id: string) => ({ pathname: '/foods/[id]/edit' as const, params: { id } }),
  newRecipe: () => ({ pathname: '/recipes/[id]/edit' as const, params: { id: 'new' } }),
  editRecipe: (id: string) => ({ pathname: '/recipes/[id]/edit' as const, params: { id } }),
  /** A recipe in the server's shared library, by its id there. */
  sharedRecipe: (id: string) => ({ pathname: '/library/[id]' as const, params: { id } }),
  goal: (mode: FlowMode) => ({ pathname: '/goal' as const, params: { mode } }),
  program: (mode: FlowMode) => ({ pathname: '/program' as const, params: { mode } }),
  /** One measurement, by its key in `body.METRICS`. */
  metric: (key: string) => ({ pathname: '/metric/[key]' as const, params: { key } }),
  /** Log Measurements, on this day; today without one. */
  measure: (date?: string) => ({ pathname: '/measure' as const, params: params({ date }) }),
  /** With `pose`, only the photos of that one are beside it. */
  photo: (id: string, pose?: PhotoPose) => ({
    pathname: '/photos/[id]' as const,
    params: { id, ...params({ pose }) },
  }),
  /** A photo just taken or chosen, to be given its day and pose. */
  newPhoto: ({ uri, width, height }: Picked) => ({
    pathname: '/photo' as const,
    params: { uri, width: String(width), height: String(height) },
  }),
  editPhoto: (id: string) => ({ pathname: '/photo' as const, params: { id } }),
  /** Compare, on these two photos (their ids); it chooses without them. */
  compare: (before?: string, after?: string) => ({
    pathname: '/compare' as const,
    params: params({ before, after }),
  }),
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

/** What the food editor starts with for a new food: whatever `routes.newFood` was given. */
export function useNewFoodStart(): Partial<FoodInput> {
  const { barcode, name, found } = useLocalSearchParams<{
    barcode?: string;
    name?: string;
    found?: string;
  }>();
  let start: Partial<FoodInput> = {};
  try {
    if (found) start = JSON.parse(found) as Partial<FoodInput>;
  } catch {
    // Not ours: start with the rest.
  }
  return { ...start, ...(barcode ? { barcode } : {}), ...(name ? { name } : {}) };
}

/** What Quick Add edits, if it isn't a new one. */
export function useQuickAddOf(): { entry?: string; picked?: string } {
  const { entry, picked } = useLocalSearchParams<{ entry?: string; picked?: string }>();
  return { ...(entry ? { entry } : {}), ...(picked ? { picked } : {}) };
}

/** The id in the address of an editor; null for a new one. */
export function useEditedId(): string | null {
  const { id } = useLocalSearchParams<{ id: string }>();
  return !id || id === 'new' ? null : id;
}

/** What `routes.goal` or `routes.program` was given; an address that doesn't say is for a new one. */
export function useFlowMode(): FlowMode {
  return useLocalSearchParams<{ mode?: string }>().mode === 'edit' ? 'edit' : 'new';
}

/** The measurement in the address: not always one there is. */
export const useMetricKey = (): string => useLocalSearchParams<{ key: string }>().key ?? '';

/** The day Log Measurements opens on; null for today. */
export const useMeasuredDay = (): string | null => useLocalSearchParams<{ date?: string }>().date || null;

export const usePhotoId = (): string => useLocalSearchParams<{ id: string }>().id ?? '';

/** The pose whose photos are beside it; all of them when left out. */
export const usePhotoPose = () => useLocalSearchParams<{ pose?: PhotoPose }>().pose;

/** What the photo editor is for: a photo to add, or one there is (its id). Neither: the address says nothing usable. */
export function usePhotoEdit(): { picked: Picked | null; id: string | null } {
  const { id, uri, width, height } = useLocalSearchParams<Params>();
  if (id) return { picked: null, id };
  const [w, h] = [Number(width), Number(height)];
  return { picked: uri && w > 0 && h > 0 ? { uri, width: w, height: h } : null, id: null };
}

/** The photos Compare starts with. */
export function useCompared(): { before?: string; after?: string } {
  const { before, after } = useLocalSearchParams<{ before?: string; after?: string }>();
  return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
}
