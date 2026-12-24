import { type Database, transaction, withConnection } from '@/database/connection';
import type { Recipe, RecipeIngredient, RecipeInput, RecipeSummary } from '@/domain/models';
import { cleanName, validateQuantity } from '@/domain/validation';

const selectRecipes = 'SELECT id, name, category_id AS categoryId, instructions FROM recipes';

// The parent and its lines are a single write. Only call this inside a transaction.
async function insertLines(db: Database, recipeId: number, lines: readonly RecipeIngredient[]) {
  if (lines.length === 0) {
    throw new Error('A recipe needs at least one ingredient.');
  }
  for (const line of lines) {
    validateQuantity(line.quantity, 'recipe');
    await db.runAsync(
      'INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES (?, ?, ?, ?)',
      recipeId, line.ingredientId, line.quantity, line.unit,
    );
  }
}

export const recipes = {
  create(db: Database, input: RecipeInput) {
    return transaction(db, async () => {
      const result = await db.runAsync(
        'INSERT INTO recipes (name, category_id, instructions) VALUES (?, ?, ?)',
        cleanName(input.name), input.categoryId, input.instructions ?? null,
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

  update(db: Database, id: number, input: RecipeInput) {
    return transaction(db, async () => {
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
    return withConnection(db, async () => {
      const result = await db.runAsync('DELETE FROM recipes WHERE id = ?', id);
      return result.changes === 1;
    });
  },
};
