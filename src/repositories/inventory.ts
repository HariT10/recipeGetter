import { type Database, transaction, withConnection } from '@/database/connection';
import { adjustedQuantity } from '@/domain/kitchen';
import type { InventoryItem, NamedInventoryItem } from '@/domain/models';
import { validateQuantity } from '@/domain/validation';

import { resolveIngredientInTransaction } from './ingredients';
import { editRow, trackInsert } from './syncRows';

async function insertStock(db: Database, item: InventoryItem) {
  if (item.quantity !== null) validateQuantity(item.quantity, 'inventory');
  await db.runAsync(
    'INSERT INTO inventory (ingredient_id, quantity, unit) VALUES (?, ?, ?)',
    item.ingredientId, item.quantity, item.unit,
  );
  await trackInsert(db, 'stock', item.ingredientId);
}

async function updateStock(db: Database, item: InventoryItem, previousId: number) {
  if (item.quantity !== null) validateQuantity(item.quantity, 'inventory');
  return editRow(db, 'stock', previousId, async () => {
    const result = await db.runAsync(
      'UPDATE inventory SET ingredient_id = ?, quantity = ?, unit = ? WHERE ingredient_id = ?',
      item.ingredientId, item.quantity, item.unit, previousId,
    );
    return result.changes === 1;
  }, item.ingredientId);
}

export const inventory = {
  create(db: Database, item: InventoryItem) {
    return transaction(db, () => insertStock(db, item));
  },

  saveByName(db: Database, input: NamedInventoryItem, previousId?: number) {
    return transaction(db, async () => {
      const ingredientId = await resolveIngredientInTransaction(db, input.name);
      const item = { ...input, ingredientId };
      // Only move the stock reference. Recipes and staples keep their ingredient.
      if (previousId === undefined) await insertStock(db, item);
      else if (!await updateStock(db, item, previousId)) {
        throw new Error('The original inventory item no longer exists.');
      }
      return ingredientId;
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

  adjust(db: Database, ingredientId: number, direction: 1 | -1) {
    return transaction(db, async () => {
      const item = await db.getFirstAsync<InventoryItem>(
        'SELECT ingredient_id AS ingredientId, quantity, unit FROM inventory WHERE ingredient_id = ?', ingredientId,
      );
      if (!item || item.quantity === null) return false;
      const quantity = adjustedQuantity(item, direction);
      // A no-op must not invalidate a cooking undo or queue a stock change.
      if (quantity === item.quantity) return true;
      return updateStock(db, { ...item, quantity }, ingredientId);
    });
  },

  update(db: Database, item: InventoryItem) {
    return transaction(db, () => updateStock(db, item, item.ingredientId));
  },

  remove(db: Database, ingredientId: number) {
    return transaction(db, () => editRow(db, 'stock', ingredientId, async () => {
      const result = await db.runAsync('DELETE FROM inventory WHERE ingredient_id = ?', ingredientId);
      return result.changes === 1;
    }));
  },
};
