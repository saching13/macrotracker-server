import type { Macros, NamedServing, Nutrients, ServingOption, SyncRow } from '@macrotracker/shared';

/* What the screens get from the data layer. Columns keep their wire names; flags are booleans. */

export type FoodSource = SyncRow<'foods'>['source'] | 'usda' | 'indb';

export interface FoodServing extends NamedServing {
  id: string;
}

/** A food, own or reference. Its numbers are for `serving_qty` of `serving_unit` (100 g). */
export interface Food extends Omit<SyncRow<'foods'>, 'source' | 'is_favorite' | 'archived' | 'nutrients'> {
  source: FoodSource;
  is_favorite: boolean;
  /** Deleted, but still naming past entries. */
  archived: boolean;
  /** USDA's or INDB's: on this phone only, and can't be edited or deleted. */
  reference: boolean;
  nutrients: Nutrients;
  servings: FoodServing[];
}

/** A new or edited food, as the editor or Open Food Facts gives it. Numbers left out are unknown, not 0. */
export interface FoodInput {
  name: string;
  brand?: string | null;
  barcode?: string | null;
  serving_qty: number;
  serving_unit: string;
  kcal_per_serving: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g?: number | null;
  saturated_fat_g?: number | null;
  trans_fat_g?: number | null;
  cholesterol_mg?: number | null;
  sodium_mg?: number | null;
  sugar_g?: number | null;
  nutrients?: Nutrients;
  /** `id` for one that's stored, so a form's change to it is told from a new one. */
  servings?: readonly (NamedServing & { id?: string })[];
  /** `off` for one from Open Food Facts. A saved food keeps the one it has. */
  source?: 'custom' | 'off';
}

export interface RecentFood {
  key: string;
  food: Food;
  /** What it was logged with last time. */
  option: ServingOption;
  amount: number;
}

export interface Recipe extends Omit<SyncRow<'recipes'>, 'archived'> {
  archived: boolean;
}

export interface RecipeItem {
  id: string;
  food_id: string;
  /** Null when the food isn't on this phone. */
  food: Food | null;
  /** In the food's `serving_unit`. */
  quantity: number;
}

export interface RecipeDetail extends Recipe {
  items: RecipeItem[];
}

export interface RecipeInput {
  name: string;
  /** How many servings it makes. */
  servings: number;
  /** Left out when editing: the ingredients and totals stay as they are. */
  items?: readonly {
    /** With `save`, not a food yet: it's saved with the recipe, and gets an id of its own. */
    food_id: string;
    quantity: number;
    /** A product from Open Food Facts. */
    save?: FoodInput;
  }[];
}

export interface DiaryEntry extends Macros {
  id: string;
  date: string;
  /** `HH:mm`: where it sits on the day. */
  time: string;
  kind: 'food' | 'recipe' | 'quick';
  food_id: string | null;
  recipe_id: string | null;
  name: string;
  /** Its food or recipe isn't on this phone; the numbers are the entry's own, so they still hold. */
  missing: boolean;
  /** How much, in `unit` ("1.5", "cup"); null for a quick add. */
  amount: number | null;
  unit: string | null;
  /** The amount in the food's base unit, or servings of a recipe. */
  quantity: number;
  created_at: string;
}

export interface DayTargets extends Macros {
  effective_date: string;
  /** 1 (Monday) to 7 when they're for that weekday only. */
  weekday: number | null;
}

export interface DiaryDay {
  date: string;
  /** By time. */
  entries: DiaryEntry[];
  totals: Macros;
  /** Null before the first check-in. */
  targets: DayTargets | null;
  /** Marked as not fully logged. */
  partial: boolean;
}

export interface DiaryWeekDay {
  date: string;
  totals: Macros;
  targets: DayTargets | null;
  /** 0: nothing logged. */
  entries: number;
  /** Calories eaten ÷ the target; null without a target. */
  progress: number | null;
  partial: boolean;
}

/** A day whose food looks partly logged, or is marked so. */
export interface PartialDay {
  date: string;
  /** Logged that day. */
  kcal: number;
  /** Left out of the estimate. */
  marked: boolean;
}

/** Something chosen in Log Food and not logged yet. Its macros are worked out when it's picked. */
export interface PickedItem extends Macros {
  /** Tells picked items apart; nothing else uses it. */
  key: string;
  kind: 'food' | 'recipe' | 'quick';
  name: string;
  food_id: string | null;
  /** One of the phone's USDA or INDB foods, which can't be deleted. */
  reference?: boolean;
  recipe_id: string | null;
  quantity: number;
  serving_label: string | null;
  serving_amount: number | null;
  /** A food from Open Food Facts that isn't saved yet: logging it saves it too. */
  save?: FoodInput;
}

/** What a diary entry can have changed. */
export interface EntryChange {
  /** `HH:mm`. */
  time?: string;
  /** `YYYY-MM-DD`. */
  date?: string;
  /** In the entry's own unit: its saved macros change in proportion. Not for a quick add. */
  amount?: number;
  /** For a quick add only. */
  macros?: Macros;
}

/** A deleted diary entry, whole: hand it to `restoreEntry` for Undo. */
export type DeletedEntry = SyncRow<'log_entries'>;
