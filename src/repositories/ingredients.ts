import { uuid } from 'expo';

import { type Database, transaction, withConnection } from '@/database/connection';
import type { Ingredient } from '@/domain/models';
import { normalizeIngredientName } from '@/domain/validation';

import { editRow, trackInsert } from './syncRows';

async function insert(db: Database, normalized: string) {
  const result = await db.runAsync('INSERT INTO ingredients (name, sync_id) VALUES (?, ?)', normalized, uuid.v4());
  await trackInsert(db, 'ingredient', result.lastInsertRowId);
  return result.lastInsertRowId;
}

// The caller holds the write transaction. Do not enqueue a nested repository call.
export async function resolveIngredientInTransaction(db: Database, name: string) {
  const normalized = normalizeIngredientName(name);
  const existing = await db.getFirstAsync<{ id: number }>(
    'SELECT id FROM ingredients WHERE name = ?', normalized,
  );
  if (existing) return existing.id;
  return insert(db, normalized);
}

export const ingredients = {
  create(db: Database, name: string) {
    return transaction(db, () => insert(db, normalizeIngredientName(name)));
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
    return transaction(db, () => editRow(db, 'ingredient', id, async () => {
      const result = await db.runAsync(
        'UPDATE ingredients SET name = ? WHERE id = ?', normalizeIngredientName(name), id,
      );
      return result.changes === 1;
    }));
  },

  remove(db: Database, id: number) {
    return transaction(db, () => editRow(db, 'ingredient', id, async () => {
      const result = await db.runAsync('DELETE FROM ingredients WHERE id = ?', id);
      return result.changes === 1;
    }));
  },
};
