import { type Database, transaction, withConnection } from '@/database/connection';
import { defaultStapleNames } from '@/domain/kitchen';
import type { PantryStaple } from '@/domain/models';

import { resolveIngredientInTransaction } from './ingredients';
import { editRow, trackInsert } from './syncRows';

type StapleRow = { ingredient_id: number; enabled: number };

function toStaple(row: StapleRow): PantryStaple {
  return { ingredientId: row.ingredient_id, enabled: row.enabled === 1 };
}

async function insertStaple(db: Database, item: PantryStaple) {
  await db.runAsync(
    'INSERT INTO pantry_staples (ingredient_id, enabled) VALUES (?, ?)',
    item.ingredientId, Number(item.enabled),
  );
  await trackInsert(db, 'staple', item.ingredientId);
}

export const pantryStaples = {
  create(db: Database, item: PantryStaple) {
    return transaction(db, () => insertStaple(db, item));
  },

  addByName(db: Database, name: string) {
    return transaction(db, async () => {
      const ingredientId = await resolveIngredientInTransaction(db, name);
      await insertStaple(db, { ingredientId, enabled: true });
      return ingredientId;
    });
  },

  get(db: Database, ingredientId: number) {
    return withConnection(db, async () => {
      const row = await db.getFirstAsync<StapleRow>(
        'SELECT ingredient_id, enabled FROM pantry_staples WHERE ingredient_id = ?', ingredientId,
      );
      return row && toStaple(row);
    });
  },

  list(db: Database) {
    return withConnection(db, async () => {
      const rows = await db.getAllAsync<StapleRow>(
        'SELECT ingredient_id, enabled FROM pantry_staples ORDER BY ingredient_id',
      );
      return rows.map(toStaple);
    });
  },

  update(db: Database, item: PantryStaple) {
    return transaction(db, () => editRow(db, 'staple', item.ingredientId, async () => {
      const result = await db.runAsync(
        'UPDATE pantry_staples SET enabled = ? WHERE ingredient_id = ?',
        Number(item.enabled), item.ingredientId,
      );
      return result.changes === 1;
    }));
  },

  remove(db: Database, ingredientId: number) {
    return transaction(db, () => editRow(db, 'staple', ingredientId, async () => {
      const placeholders = defaultStapleNames.map(() => '?').join(', ');
      const result = await db.runAsync(
        `DELETE FROM pantry_staples WHERE ingredient_id = ?
         AND ingredient_id NOT IN (SELECT id FROM ingredients WHERE name IN (${placeholders}))`,
        ingredientId, ...defaultStapleNames,
      );
      return result.changes === 1;
    }));
  },
};
