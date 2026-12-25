import type { Database } from '@/database/connection';
import { quantityText } from '@/domain/validation';

import { type Snapshot, trackEdit } from './syncChanges';

type RowKind = 'category' | 'ingredient' | 'stock' | 'staple' | 'favourite' | 'feedback';

// Capture database values, including normalized names and original timestamps.
// Local IDs and stock revisions never become part of the command.
async function snapshot(db: Database, kind: RowKind, id: number | string): Promise<Snapshot | null> {
  switch (kind) {
    case 'category':
    case 'ingredient': {
      const row = await db.getFirstAsync<{ key: string; name: string; isDefault?: number }>(
        kind === 'category'
          ? 'SELECT sync_id AS key, name, is_default AS isDefault FROM categories WHERE id = ?'
          : 'SELECT sync_id AS key, name FROM ingredients WHERE id = ?', id,
      );
      if (!row) return null;
      const { key, ...value } = row;
      return { kind, key, value };
    }
    case 'stock': {
      const row = await db.getFirstAsync<{ key: string; quantity: number | null; unit: string | null }>(
        `SELECT i.sync_id AS key, s.quantity, s.unit FROM inventory s
         JOIN ingredients i ON i.id = s.ingredient_id WHERE i.id = ?`, id,
      );
      if (!row) return null;
      const { key, quantity, unit } = row;
      return { kind, key, value: { quantity: quantity === null ? null : quantityText(quantity), unit },
        references: [{ kind: 'ingredient', key }] };
    }
    case 'staple': {
      const row = await db.getFirstAsync<{ key: string; enabled: number }>(
        `SELECT i.sync_id AS key, s.enabled FROM pantry_staples s
         JOIN ingredients i ON i.id = s.ingredient_id WHERE i.id = ?`, id,
      );
      return row && { kind, key: row.key, value: { enabled: !!row.enabled },
        references: [{ kind: 'ingredient', key: row.key }] };
    }
    case 'favourite': {
      const row = await db.getFirstAsync<{ key: string; createdAt: number }>(
        `SELECT r.sync_id AS key, f.created_at AS createdAt FROM favourite_recipes f
         JOIN recipes r ON r.id = f.recipe_id WHERE r.id = ?`, id,
      );
      return row && { kind, key: row.key, value: { enabled: true, createdAt: row.createdAt },
        references: [{ kind: 'recipe', key: row.key }] };
    }
    case 'feedback': {
      const row = await db.getFirstAsync<{ key: string; rating: string; updatedAt: number }>(
        `SELECT k.entity_key AS key, f.rating, f.updated_at AS updatedAt
         FROM recommendation_feedback f JOIN sync_feedback_keys k USING(target_key) WHERE f.target_key = ?`, id,
      );
      if (!row) return null;
      const { key, rating, updatedAt } = row;
      const recipeIds = key.slice(5).split(',');
      return { kind, key, value: { rating, updatedAt, recipeIds },
        references: recipeIds.map(key => ({ kind: 'recipe', key })) };
    }
  }
}

// Call only inside the owning repository transaction.
export async function trackInsert(db: Database, kind: RowKind, id: number) {
  const row = await snapshot(db, kind, id);
  if (!row) throw new Error('Missing inserted record.');
  await trackEdit(db, null, row);
}

export async function editRow<T>(
  db: Database, kind: RowKind, id: number | string, write: () => Promise<T>, newId = id,
) {
  const before = await snapshot(db, kind, id);
  const result = await write();
  await trackEdit(db, before, await snapshot(db, kind, newId));
  return result;
}
