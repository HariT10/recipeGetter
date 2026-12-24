import { type Database, withConnection } from '@/database/connection';
import type { InventoryItem } from '@/domain/models';
import { validateQuantity } from '@/domain/validation';

export const inventory = {
  create(db: Database, item: InventoryItem) {
    return withConnection(db, async () => {
      if (item.quantity !== null) validateQuantity(item.quantity, 'inventory');
      await db.runAsync(
        'INSERT INTO inventory (ingredient_id, quantity, unit) VALUES (?, ?, ?)',
        item.ingredientId, item.quantity, item.unit,
      );
    });
  },

  get(db: Database, ingredientId: number) {
    return withConnection(db, () =>
      db.getFirstAsync<InventoryItem>(
        'SELECT ingredient_id AS ingredientId, quantity, unit FROM inventory WHERE ingredient_id = ?',
        ingredientId,
      ),
    );
  },

  list(db: Database) {
    return withConnection(db, () =>
      db.getAllAsync<InventoryItem>(
        'SELECT ingredient_id AS ingredientId, quantity, unit FROM inventory ORDER BY ingredient_id',
      ),
    );
  },

  update(db: Database, item: InventoryItem) {
    return withConnection(db, async () => {
      if (item.quantity !== null) validateQuantity(item.quantity, 'inventory');
      const result = await db.runAsync(
        'UPDATE inventory SET quantity = ?, unit = ? WHERE ingredient_id = ?',
        item.quantity, item.unit, item.ingredientId,
      );
      return result.changes === 1;
    });
  },

  remove(db: Database, ingredientId: number) {
    return withConnection(db, async () => {
      const result = await db.runAsync('DELETE FROM inventory WHERE ingredient_id = ?', ingredientId);
      return result.changes === 1;
    });
  },
};
