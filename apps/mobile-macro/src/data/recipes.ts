import type { SyncRow } from '@macrotracker/shared';
import { and, asc, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import { log_entries, recipe_items, recipes } from '../db/schema';
import { foodsById } from './foods';
import type { MacroData } from './macro-data';
import type { Recipe, RecipeDetail } from './types';

const toRecipe = (row: typeof recipes.$inferSelect): Recipe => ({ ...row, archived: row.archived === 1 });

/** Every recipe by id, hidden ones too: past entries still name them. */
export const recipesById = (data: MacroData): Map<string, Recipe> =>
  data.cached('recipes', ['recipes'], () => {
    const rows = data.db.select().from(recipes).orderBy(desc(recipes.created_at), asc(recipes.id)).all();
    return new Map(rows.map((r) => [r.id, toRecipe(r)]));
  });

/** The recipes to choose from, newest first. */
export const listRecipes = (data: MacroData): Recipe[] =>
  data.cached('recipe-list', ['recipes'], () => [...recipesById(data).values()].filter((r) => !r.archived));

/** By recipe, how many servings it was last logged with. */
export const lastServings = (data: MacroData): ReadonlyMap<string, number> =>
  data.cached('last-servings', ['log_entries'], () => {
    const rows = data.db
      .select({ id: log_entries.recipe_id, servings: log_entries.quantity })
      .from(log_entries)
      .where(and(isNotNull(log_entries.recipe_id), gt(log_entries.quantity, 0)))
      .orderBy(asc(log_entries.created_at))
      .all();
    return new Map(rows.map((r) => [r.id!, r.servings])); // the latest wins
  });

export const recipeRow = (data: MacroData, id: string): SyncRow<'recipes'> | undefined =>
  data.db.select().from(recipes).where(eq(recipes.id, id)).get();

/** In the order they were added: the rows have no position of their own. */
export const recipeItemRows = (data: MacroData, recipeId: string): SyncRow<'recipe_items'>[] =>
  data.db
    .select()
    .from(recipe_items)
    .where(eq(recipe_items.recipe_id, recipeId))
    .orderBy(sql`rowid`)
    .all();

export function recipeById(data: MacroData, id: string): RecipeDetail | null {
  const recipe = recipesById(data).get(id);
  if (!recipe) return null;
  const items = recipeItemRows(data, id);
  const foods = new Map(
    foodsById(
      data,
      items.map((i) => i.food_id),
    ).map((f) => [f.id, f]),
  );
  return {
    ...recipe,
    items: items.map((i) => ({
      id: i.id,
      food_id: i.food_id,
      food: foods.get(i.food_id) ?? null,
      quantity: i.quantity,
    })),
  };
}
