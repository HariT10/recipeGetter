import { uuid } from 'expo';

import { type Database, transaction, withConnection } from '@/database/connection';
import type { Category } from '@/domain/models';
import { cleanName } from '@/domain/validation';

import { editRow, trackInsert } from './syncRows';

type CategoryRow = { id: number; name: string; is_default: number };

function toCategory(row: CategoryRow): Category {
  return { id: row.id, name: row.name, isDefault: row.is_default === 1 };
}

export const categories = {
  create(db: Database, name: string) {
    return transaction(db, async () => {
      const result = await db.runAsync('INSERT INTO categories (name, sync_id) VALUES (?, ?)', cleanName(name), uuid.v4());
      await trackInsert(db, 'category', result.lastInsertRowId);
      return result.lastInsertRowId;
    });
  },

  get(db: Database, id: number) {
    return withConnection(db, async () => {
      const row = await db.getFirstAsync<CategoryRow>(
        'SELECT id, name, is_default FROM categories WHERE id = ?', id,
      );
      return row && toCategory(row);
    });
  },

  list(db: Database) {
    return withConnection(db, async () => {
      const rows = await db.getAllAsync<CategoryRow>(
        'SELECT id, name, is_default FROM categories ORDER BY is_default DESC, id',
      );
      return rows.map(toCategory);
    });
  },

  rename(db: Database, id: number, name: string) {
    return transaction(db, () => editRow(db, 'category', id, async () => {
      const result = await db.runAsync(
        'UPDATE categories SET name = ? WHERE id = ? AND is_default = 0', cleanName(name), id,
      );
      return result.changes === 1;
    }));
  },

  remove(db: Database, id: number) {
    return transaction(db, () => editRow(db, 'category', id, async () => {
      const result = await db.runAsync('DELETE FROM categories WHERE id = ? AND is_default = 0', id);
      return result.changes === 1;
    }));
  },
};
