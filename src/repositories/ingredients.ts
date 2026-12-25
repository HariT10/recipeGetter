import { type Database, withConnection } from '@/database/connection';
import type { Ingredient } from '@/domain/models';
import { normalizeIngredientName } from '@/domain/validation';

// The caller holds the write transaction. Do not enqueue a nested repository call.
export async function resolveIngredientInTransaction(db: Database, name: string) {
  const normalized = normalizeIngredientName(name);
  const existing = await db.getFirstAsync<{ id: number }>(
    'SELECT id FROM ingredients WHERE name = ?', normalized,
  );
  if (existing) return existing.id;
  const result = await db.runAsync('INSERT INTO ingredients (name) VALUES (?)', normalized);
  return result.lastInsertRowId;
}

export const ingredients = {
  create(db: Database, name: string) {
    return withConnection(db, async () => {
      const result = await db.runAsync(
        'INSERT INTO ingredients (name) VALUES (?)', normalizeIngredientName(name),
      );
      return result.lastInsertRowId;
    });
  },

  get(db: Database, id: number) {
    return withConnection(db, () =>
      db.getFirstAsync<Ingredient>('SELECT id, name FROM ingredients WHERE id = ?', id),
    );
  },

  findByName(db: Database, name: string) {
    return withConnection(db, () =>
      db.getFirstAsync<Ingredient>(
        'SELECT id, name FROM ingredients WHERE name = ?', normalizeIngredientName(name),
      ),
    );
  },

  list(db: Database) {
    return withConnection(db, () =>
      db.getAllAsync<Ingredient>('SELECT id, name FROM ingredients ORDER BY name'),
    );
  },

  rename(db: Database, id: number, name: string) {
    return withConnection(db, async () => {
      const result = await db.runAsync(
        'UPDATE ingredients SET name = ? WHERE id = ?', normalizeIngredientName(name), id,
      );
      return result.changes === 1;
    });
  },

  remove(db: Database, id: number) {
    return withConnection(db, async () => {
      const result = await db.runAsync('DELETE FROM ingredients WHERE id = ?', id);
      return result.changes === 1;
    });
  },
};
