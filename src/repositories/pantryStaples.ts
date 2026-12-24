import { type Database, withConnection } from '@/database/connection';
import type { PantryStaple } from '@/domain/models';

type StapleRow = { ingredient_id: number; enabled: number };

function toStaple(row: StapleRow): PantryStaple {
  return { ingredientId: row.ingredient_id, enabled: row.enabled === 1 };
}

export const pantryStaples = {
  create(db: Database, item: PantryStaple) {
    return withConnection(db, async () => {
      await db.runAsync(
        'INSERT INTO pantry_staples (ingredient_id, enabled) VALUES (?, ?)',
        item.ingredientId, Number(item.enabled),
      );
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
    return withConnection(db, async () => {
      const result = await db.runAsync(
        'UPDATE pantry_staples SET enabled = ? WHERE ingredient_id = ?',
        Number(item.enabled), item.ingredientId,
      );
      return result.changes === 1;
    });
  },

  remove(db: Database, ingredientId: number) {
    return withConnection(db, async () => {
      const result = await db.runAsync('DELETE FROM pantry_staples WHERE ingredient_id = ?', ingredientId);
      return result.changes === 1;
    });
  },
};
