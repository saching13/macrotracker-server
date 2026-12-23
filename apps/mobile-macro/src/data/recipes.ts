import type { SyncRow } from '@macrotracker/shared';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { recipe_items, recipes } from '../db/schema';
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
