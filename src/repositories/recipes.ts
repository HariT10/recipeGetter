import { uuid } from 'expo';

import { type Database, withConnection } from '@/database/connection';
import type { Dish } from '@/domain/ingredientMatching';
import type { NamedRecipeInput, Recipe, RecipeCard, RecipeIngredient, RecipeInput, RecipeSummary } from '@/domain/models';
import { cleanName, validateQuantity } from '@/domain/validation';

import { resolveIngredientInTransaction } from './ingredients';
import { recipeWrite } from './photos';

type RecipeWrite = RecipeInput | NamedRecipeInput;

const selectRecipes = 'SELECT id, name, category_id AS categoryId, instructions FROM recipes';

// The parent and its lines are a single write. Only call this inside a transaction.
async function insertLines(db: Database, recipeId: number, lines: RecipeWrite['ingredients']) {
  if (lines.length === 0) {
    throw new Error('A recipe needs at least one ingredient.');
  }
  for (const line of lines) {
    if (line.quantity !== null) validateQuantity(line.quantity, 'recipe');
    const ingredientId = 'ingredientId' in line
      ? line.ingredientId
      : await resolveIngredientInTransaction(db, line.name);
    await db.runAsync(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES (?, ?, ?, ?)',
      recipeId, ingredientId, line.quantity, line.unit,
    );
  }
}

export const recipes = {
  create(db: Database, input: RecipeWrite, photo?: string | null) {
    return recipeWrite(db, undefined, photo, async () => {
      const result = await db.runAsync(
        'INSERT INTO recipes (name, category_id, instructions, sync_id) VALUES (?, ?, ?, ?)',
        cleanName(input.name), input.categoryId, input.instructions ?? null, uuid.v4(),
      );
      await insertLines(db, result.lastInsertRowId, input.ingredients);
      return result.lastInsertRowId;
    });
  },

  get(db: Database, id: number): Promise<Recipe | null> {
    return withConnection(db, async () => {
      const row = await db.getFirstAsync<RecipeSummary>(`${selectRecipes} WHERE id = ?`, id);
      if (!row) return null;
      const ingredients = await db.getAllAsync<RecipeIngredient>(
        `SELECT ingredient_id AS ingredientId, quantity, unit
         FROM recipe_ingredients WHERE recipe_id = ? ORDER BY ingredient_id`, id,
      );
      return { ...row, ingredients };
    });
  },

  list(db: Database, categoryId?: number) {
    return withConnection(db, () =>
      categoryId === undefined
        ? db.getAllAsync<RecipeSummary>(`${selectRecipes} ORDER BY name, id`)
        : db.getAllAsync<RecipeSummary>(`${selectRecipes} WHERE category_id = ? ORDER BY name, id`, categoryId),
    );
  },

  listCards(db: Database) {
    return withConnection(db, () =>
      db.getAllAsync<RecipeCard>(
        `SELECT r.id, r.name, r.category_id AS categoryId, COUNT(ri.ingredient_id) AS ingredientCount
         FROM recipes r LEFT JOIN recipe_ingredients ri ON ri.recipe_id = r.id
         GROUP BY r.id ORDER BY r.name COLLATE NOCASE, r.id`,
      ),
    );
  },

  listForRecommendations(db: Database) {
    return withConnection(db, async () => {
      // One read for the whole library. Instructions stay on the detail screen.
      const rows = await db.getAllAsync<RecipeIngredient & Pick<Dish, 'id' | 'name' | 'categoryId'>>(
        `SELECT r.id, r.name, r.category_id AS categoryId,
                ri.ingredient_id AS ingredientId, ri.quantity, ri.unit
         FROM recipes r JOIN recipe_ingredients ri ON ri.recipe_id = r.id
         ORDER BY r.name COLLATE NOCASE, r.id, ri.ingredient_id`,
      );
      const dishes: Dish[] = [];
      for (const { id, name, categoryId, ...line } of rows) {
        let dish = dishes[dishes.length - 1];
        if (dish?.id !== id) {
          dish = { id, name, categoryId, ingredients: [] };
          dishes.push(dish);
        }
        dish.ingredients.push(line);
      }
      return dishes;
    });
  },

  update(db: Database, id: number, input: RecipeWrite, photo?: string | null) {
    return recipeWrite(db, id, photo, async () => {
      const result = await db.runAsync(
        'UPDATE recipes SET name = ?, category_id = ?, instructions = ? WHERE id = ?',
        cleanName(input.name), input.categoryId, input.instructions ?? null, id,
      );
      if (result.changes === 0) return false;
      await db.runAsync('DELETE FROM recipe_ingredients WHERE recipe_id = ?', id);
      await insertLines(db, id, input.ingredients);
      return true;
    });
  },

  remove(db: Database, id: number) {
    return recipeWrite(db, id, null, async () => {
      const result = await db.runAsync('DELETE FROM recipes WHERE id = ?', id);
      return result.changes === 1;
    });
  },
};
