import { foodMacros, recipeMacros, type Macros, type ServingOption } from '@macrotracker/shared';
import type { Food, FoodInput, PickedItem, Recipe } from './types';

/* Turning a choice in Log Food into what will be logged: the amount, and the macros at that amount. */

/** The amount isn't one that can be logged (0, less, or not a number). */
export class AmountError extends Error {
  constructor(message = 'The amount must be more than 0.') {
    super(message);
    this.name = 'AmountError';
  }
}

export function checkAmount(amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) throw new AmountError();
}

let picked = 0;
const nextKey = () => `picked-${++picked}`;

/** `amount` of a serving of a food: 2 of `{label: 'cup', base_amount: 80}` is 160 g. */
export function pickFood(food: Food, option: ServingOption, amount: number): PickedItem {
  return { ...picking(food, option, amount), food_id: food.id, reference: food.reference };
}

/** The same for a food from Open Food Facts that isn't saved: logging it saves it. */
export function pickNewFood(food: FoodInput, option: ServingOption, amount: number): PickedItem {
  return { ...picking(food, option, amount), save: food };
}

function picking(food: Food | FoodInput, option: ServingOption, amount: number): PickedItem {
  checkAmount(amount);
  if (!(food.serving_qty > 0)) throw new AmountError(`${food.name} has no serving size.`);
  const quantity = amount * option.base_amount;
  checkAmount(quantity);
  return {
    key: nextKey(),
    kind: 'food',
    name: food.name,
    food_id: null,
    recipe_id: null,
    quantity,
    serving_label: option.label,
    serving_amount: amount,
    ...foodMacros(food, quantity),
  };
}

export function pickRecipe(recipe: Recipe, servings: number): PickedItem {
  checkAmount(servings);
  return {
    key: nextKey(),
    kind: 'recipe',
    name: recipe.name,
    food_id: null,
    recipe_id: recipe.id,
    quantity: servings,
    serving_label: 'serving',
    serving_amount: servings,
    ...recipeMacros(recipe, servings),
  };
}

export function pickQuick(macros: Macros): PickedItem {
  checkMacros(macros);
  const { kcal, protein_g, carb_g, fat_g } = macros;
  return {
    key: nextKey(),
    kind: 'quick',
    name: 'Quick Add',
    food_id: null,
    recipe_id: null,
    quantity: 1,
    serving_label: null,
    serving_amount: null,
    kcal,
    protein_g,
    carb_g,
    fat_g,
  };
}

/** A quick add needs something in it. */
export function checkMacros(m: Macros): void {
  const all = [m.kcal, m.protein_g, m.carb_g, m.fat_g];
  if (all.some((v) => !Number.isFinite(v) || v < 0)) throw new AmountError('Enter 0 or more.');
  if (all.every((v) => v === 0)) throw new AmountError('Enter calories or a macro.');
}
