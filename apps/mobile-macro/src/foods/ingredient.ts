import type { ServingOption } from '@macrotracker/shared';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import type { Food } from '../data/types';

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
}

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
