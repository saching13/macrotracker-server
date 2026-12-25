import type { ServingOption } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import type { Food, FoodInput } from '../data/types';

/*
 * Choosing a recipe's ingredient: a food, then how much of it, in one sheet
 * over the recipe's form. The form waits here, as a route's params can't hold
 * a function. One is chosen at a time.
 */

export interface Ingredient {
  food: Food;
  /** What it was measured in, and how many of those. */
  option: ServingOption;
  amount: number;
  /** In the food's `serving_unit`, as a recipe stores it. */
  quantity: number;
  /** A product from Open Food Facts that isn't saved yet: the recipe saves it too. */
  save?: FoodInput;
}

/** A product as a food, before it's saved. Its id is only for telling ingredients apart. */
export const unsavedFood = (p: FoodInput): Food => ({
  id: `off/${p.barcode ?? p.name}`,
  name: p.name,
  brand: p.brand ?? null,
  barcode: p.barcode ?? null,
  serving_qty: p.serving_qty,
  serving_unit: p.serving_unit,
  kcal_per_serving: p.kcal_per_serving,
  protein_g: p.protein_g,
  carb_g: p.carb_g,
  fat_g: p.fat_g,
  fiber_g: p.fiber_g ?? null,
  saturated_fat_g: p.saturated_fat_g ?? null,
  trans_fat_g: p.trans_fat_g ?? null,
  cholesterol_mg: p.cholesterol_mg ?? null,
  sodium_mg: p.sodium_mg ?? null,
  sugar_g: p.sugar_g ?? null,
  nutrients: p.nutrients ?? {},
  servings: (p.servings ?? []).map((s, i) => ({ ...s, id: String(i) })),
  source: 'off',
  is_favorite: false,
  archived: false,
  reference: false,
});

export interface IngredientRequest {
  /** The one being changed; left out to add one. */
  editing?: Ingredient;
  onDone: (chosen: Ingredient) => void;
  onRemove?: () => void;
}

let current: IngredientRequest | null = null;

/** Null when nothing asked (a link, a relaunch). */
export const ingredientRequest = (): IngredientRequest | null => current;

/** Takes the open request, to answer it: a second tap finds none. */
export function takeIngredientRequest(): IngredientRequest | null {
  const request = current;
  current = null;
  return request;
}

/** Forgets the request its sheet was closed without answering. */
export function dropIngredientRequest(request: IngredientRequest | null): void {
  if (current === request) current = null;
}

/** Opens the food list to add one, or the amount of the one being changed. */
export function useAskIngredient(): (request: IngredientRequest) => void {
  const router = useRouter();
  return useCallback(
    (request) => {
      current = request;
      // Not `push`: a double tap would open two.
      router.navigate(request.editing ? '/recipes/ingredient-amount' : '/recipes/ingredient');
    },
    [router],
  );
}
