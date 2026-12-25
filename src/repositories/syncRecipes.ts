import type { Database } from '@/database/connection';
import { quantityText } from '@/domain/validation';

import { type Change, type Snapshot, trackEdit } from './syncChanges';

type RecipeRow = {
  key: string; name: string; categoryId: string; instructions: string | null; photoId: string | null;
};

export async function recipeSnapshot(db: Database, id: number) {
  const row = await db.getFirstAsync<RecipeRow>(
    `SELECT r.sync_id AS key, r.name, c.sync_id AS categoryId, r.instructions, p.sync_id AS photoId
     FROM recipes r JOIN categories c ON c.id = r.category_id
     LEFT JOIN recipe_photos p ON p.recipe_id = r.id WHERE r.id = ?`, id,
  );
  if (!row) return null;
  const { key, ...values } = row;
  const lines = await db.getAllAsync<{ ingredientId: string; quantity: number | null; unit: string }>(
    `SELECT i.sync_id AS ingredientId, l.quantity, l.unit FROM recipe_ingredients l
     JOIN ingredients i ON i.id = l.ingredient_id WHERE l.recipe_id = ? ORDER BY i.sync_id`, id,
  );
  const ingredients = lines.map(({ quantity, ...line }) =>
    ({ ...line, quantity: quantity === null ? null : quantityText(quantity) }));
  return {
    kind: 'recipe', key, value: { ...values, ingredients },
    references: [
      { kind: 'category', key: values.categoryId },
      ...ingredients.map(line => ({ kind: 'ingredient' as const, key: line.ingredientId })),
    ],
  } satisfies Snapshot;
}

// The v3 BEFORE DELETE trigger removes an entire feedback target, even a meal.
// Resolve every member while all recipes and membership rows still exist.
export function recipeCascades(db: Database, id: number) {
  return db.getAllAsync<Change>(
    `SELECT 'favourite' AS kind, r.sync_id AS key, 'delete' AS action
       FROM favourite_recipes f JOIN recipes r ON r.id = f.recipe_id WHERE f.recipe_id = ?
     UNION ALL
     SELECT 'feedback', k.entity_key, 'delete' FROM sync_feedback_keys k
       JOIN feedback_recipes f USING(target_key) WHERE f.recipe_id = ?`, id, id,
  );
}

type RecipeSnapshot = Awaited<ReturnType<typeof recipeSnapshot>>;

export async function trackRecipe(db: Database, before: RecipeSnapshot, after: RecipeSnapshot, cascades: Change[]) {
  const changes = after ? [] : cascades;
  const previous = before?.value.photoId;
  const current = after?.value.photoId;
  if (previous !== current) {
    if (previous) changes.push({ kind: 'photo', key: previous, action: 'delete' });
    if (current) {
      changes.push({ kind: 'photo', key: current, action: 'create' });
      // Pin the native file or web JPEG independently of the live recipe row.
      await db.runAsync(
        `INSERT INTO sync_photo_transfers(photo_id, recipe_sync_id, file_key, jpeg, direction)
         SELECT p.sync_id, r.sync_id, p.file_key, p.jpeg, 'upload'
         FROM recipe_photos p JOIN recipes r ON r.id = p.recipe_id
         WHERE p.sync_id = ? AND (SELECT mode FROM sync_profile) = 'account'`, current,
      );
    }
  }
  await trackEdit(db, before, after, changes);
}
