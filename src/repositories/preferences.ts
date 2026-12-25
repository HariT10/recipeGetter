import { type Database, transaction, withConnection } from '@/database/connection';
import {
  type Favourite, type Feedback, type Rating, type RecommendationTarget, targetKey,
} from '@/domain/personalization';

import { editRow } from './syncRows';

export const favourites = {
  list(db: Database) {
    return withConnection(db, () => db.getAllAsync<Favourite>(
      'SELECT recipe_id AS recipeId, created_at AS createdAt FROM favourite_recipes ORDER BY recipe_id',
    ));
  },

  set(db: Database, recipeId: number, enabled: boolean, now = Date.now()) {
    return transaction(db, () => editRow(db, 'favourite', recipeId, async () => {
      if (enabled) {
        await db.runAsync(
          'INSERT INTO favourite_recipes (recipe_id, created_at) VALUES (?, ?) ON CONFLICT(recipe_id) DO NOTHING',
          recipeId, now,
        );
      } else {
        await db.runAsync('DELETE FROM favourite_recipes WHERE recipe_id = ?', recipeId);
      }
    }));
  },
};

export const feedback = {
  list(db: Database) {
    return withConnection(db, async () => {
      const rows = await db.getAllAsync<{
        key: string; recipeId: number; rating: Rating; updatedAt: number;
      }>(
        `SELECT f.target_key AS key, r.recipe_id AS recipeId, f.rating, f.updated_at AS updatedAt
         FROM recommendation_feedback f JOIN feedback_recipes r ON r.target_key = f.target_key
         ORDER BY f.target_key, r.recipe_id`,
      );
      const results = new Map<string, Feedback & { recipeIds: number[] }>();
      for (const { key, recipeId, rating, updatedAt } of rows) {
        const previous = results.get(key);
        if (previous) previous.recipeIds.push(recipeId);
        else results.set(key, {
          kind: key.startsWith('meal:') ? 'meal' : 'dish', recipeIds: [recipeId], rating, updatedAt,
        });
      }
      return [...results.values()];
    });
  },

  set(db: Database, target: RecommendationTarget, rating: Rating | null, now = Date.now()) {
    return transaction(db, () => {
      const key = targetKey(target);
      return editRow(db, 'feedback', key, async () => {
        if (rating === null) {
          await db.runAsync('DELETE FROM recommendation_feedback WHERE target_key = ?', key);
          return;
        }
        const inserted = await db.runAsync(
          `INSERT INTO recommendation_feedback (target_key, rating, updated_at)
           VALUES (?, ?, ?) ON CONFLICT(target_key) DO NOTHING`,
          key, rating, now,
        );
        if (!inserted.changes) {
          await db.runAsync(
            'UPDATE recommendation_feedback SET rating = ?, updated_at = ? WHERE target_key = ? AND rating <> ?',
            rating, now, key, rating,
          );
          return;
        }
        for (const id of target.recipeIds) {
          await db.runAsync('INSERT INTO feedback_recipes (target_key, recipe_id) VALUES (?, ?)', key, id);
        }
      });
    });
  },
};
