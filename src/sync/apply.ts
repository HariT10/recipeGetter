import { uuid } from 'expo';

import type { Database } from '@/database/connection';
import { targetKey } from '@/domain/personalization';

import type { RemoteRow } from './protocol';

type Parent = 'categories' | 'ingredients' | 'recipes';

async function localId(db: Database, table: Parent, key: string) {
  const row = await db.getFirstAsync<{ id: number }>(`SELECT id FROM ${table} WHERE sync_id=?`, key);
  if (!row) throw new Error('Missing dependency');
  return row.id;
}

// A snapshot can be the only remaining occurrence of a deleted recipe. Reuse
// its original mapping and keep future AUTOINCREMENT IDs above that range.
async function historicalId(db: Database, kind: 'recipe' | 'category' | 'ingredient', key: string) {
  const table = kind === 'category' ? 'categories' : kind + 's';
  const history = kind === 'ingredient' ? 'cooking_deductions' : 'cooking_event_recipes';
  const result = await db.getFirstAsync<{ id: number }>(`
    SELECT coalesce((SELECT id FROM ${table} WHERE sync_id=?),
      (SELECT ${kind}_id FROM ${history} WHERE ${kind}_sync_id=? LIMIT 1),
      1 + max(coalesce((SELECT max(id) FROM ${table}),0), coalesce((SELECT max(${kind}_id) FROM ${history}),0),
        coalesce((SELECT seq FROM sqlite_sequence WHERE name=?),0))) AS id`, key, key, table);
  if (!result) throw new Error('Missing history identity');
  if (kind === 'recipe') {
    await db.runAsync("INSERT INTO sqlite_sequence(name,seq) SELECT 'recipes',0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='recipes')");
    await db.runAsync("UPDATE sqlite_sequence SET seq=max(seq,?) WHERE name='recipes'", result.id);
  }
  return result.id;
}

async function remove(db: Database, { kind, key }: RemoteRow) {
  switch (kind) {
    case 'category': return db.runAsync('DELETE FROM categories WHERE sync_id=?', key);
    case 'ingredient': return db.runAsync('DELETE FROM ingredients WHERE sync_id=?', key);
    case 'recipe': return db.runAsync('DELETE FROM recipes WHERE sync_id=?', key);
    case 'event': return db.runAsync('DELETE FROM cooking_events WHERE sync_id=?', key);
    case 'stock': case 'staple':
      return db.runAsync(`DELETE FROM ${kind === 'stock' ? 'inventory' : 'pantry_staples'}
        WHERE ingredient_id=(SELECT id FROM ingredients WHERE sync_id=?)`, key);
    case 'favourite':
      return db.runAsync('DELETE FROM favourite_recipes WHERE recipe_id=(SELECT id FROM recipes WHERE sync_id=?)', key);
    case 'feedback':
      return db.runAsync(`DELETE FROM recommendation_feedback WHERE target_key=(
        SELECT target_key FROM sync_feedback_keys WHERE entity_key=?)`, key);
  }
}

async function write(db: Database, { kind, key, value }: RemoteRow) {
  if (!value) throw new Error('Missing record');
  switch (kind) {
    case 'category':
      await db.runAsync(`INSERT INTO categories(sync_id,name,is_default) VALUES(?,?,?)
        ON CONFLICT(sync_id) DO UPDATE SET name=excluded.name`, key, value.name, Number(value.isDefault));
      break;
    case 'ingredient':
      await db.runAsync(`INSERT INTO ingredients(sync_id,name) VALUES(?,?)
        ON CONFLICT(sync_id) DO UPDATE SET name=excluded.name`, key, value.name);
      break;
    case 'stock':
      await db.runAsync(`INSERT INTO inventory(ingredient_id,quantity,unit) VALUES(?,?,?)
        ON CONFLICT(ingredient_id) DO UPDATE SET quantity=excluded.quantity,unit=excluded.unit`,
      await localId(db, 'ingredients', key), value.quantity, value.unit);
      break;
    case 'staple':
      await db.runAsync(`INSERT INTO pantry_staples(ingredient_id,enabled) VALUES(?,?)
        ON CONFLICT(ingredient_id) DO UPDATE SET enabled=excluded.enabled`,
      await localId(db, 'ingredients', key), Number(value.enabled));
      break;
    case 'recipe': {
      if (!value.ingredients.length) throw new Error('Incomplete recipe');
      // UPDATE in place preserves recipe IDs and device-only photos.
      await db.runAsync(`INSERT INTO recipes(sync_id,name,category_id,instructions) VALUES(?,?,?,?)
        ON CONFLICT(sync_id) DO UPDATE SET name=excluded.name,category_id=excluded.category_id,
        instructions=excluded.instructions`, key, value.name, await localId(db, 'categories', value.categoryId), value.instructions);
      const id = await localId(db, 'recipes', key);
      await db.runAsync('DELETE FROM recipe_ingredients WHERE recipe_id=?', id);
      for (const line of value.ingredients) {
        await db.runAsync('INSERT INTO recipe_ingredients(recipe_id,ingredient_id,quantity,unit) VALUES(?,?,?,?)',
          id, await localId(db, 'ingredients', line.ingredientId), line.quantity, line.unit);
      }
      break;
    }
    case 'favourite':
      await db.runAsync(`INSERT INTO favourite_recipes(recipe_id,created_at) VALUES(?,?)
        ON CONFLICT(recipe_id) DO UPDATE SET created_at=excluded.created_at`,
      await localId(db, 'recipes', key), value.createdAt);
      break;
    case 'feedback': {
      const ids = await Promise.all(value.recipeIds.map(id => localId(db, 'recipes', id)));
      const target = targetKey({ kind: key.startsWith('dish:') ? 'dish' : 'meal', recipeIds: ids });
      await db.runAsync('DELETE FROM recommendation_feedback WHERE target_key=?', target);
      await db.runAsync('INSERT INTO recommendation_feedback VALUES(?,?,?)', target, value.rating, value.updatedAt);
      for (const id of ids) await db.runAsync('INSERT INTO feedback_recipes VALUES(?,?)', target, id);
      break;
    }
    case 'event': {
      if (await db.getFirstAsync('SELECT 1 FROM cooking_events WHERE sync_id=?', key)) break;
      if (!value.dishes.length) throw new Error('Incomplete event');
      await db.runAsync(`INSERT INTO cooking_requests(request_id,event_sync_id,operation_id) VALUES(?,?,?)
        ON CONFLICT(request_id) DO NOTHING`, value.requestId, key, uuid.v4());
      const { lastInsertRowId: event } = await db.runAsync(`INSERT INTO cooking_events(
        sync_id,request_id,cooked_at,kind,source,surprise,category_filtered) VALUES(?,?,?,?,?,?,?)`,
      key, value.requestId, value.cookedAt, value.kind, value.source, Number(value.surprise), Number(value.categoryFiltered));
      for (const dish of value.dishes) {
        await db.runAsync(`INSERT INTO cooking_event_recipes(event_id,recipe_id,recipe_name,category_id,
          category_name,recipe_sync_id,category_sync_id) VALUES(?,?,?,?,?,?,?)`,
        event, await historicalId(db, 'recipe', dish.recipeId), dish.name, await historicalId(db, 'category', dish.categoryId),
        dish.categoryName, dish.recipeId, dish.categoryId);
      }
      // History describes a past deduction. Only the separate stock record
      // changes inventory. Never give a remote event a valid local undo token.
      for (const row of value.deductions) {
        await db.runAsync(`INSERT INTO cooking_deductions(event_id,ingredient_id,used_amount,used_unit,
          stock_unit,quantity_before,quantity_after,stock_revision,ingredient_sync_id) VALUES(?,?,?,?,?,?,?,'remote',?)`,
        event, await historicalId(db, 'ingredient', row.ingredientId), row.amount, row.unit, row.stockUnit,
        row.before, row.after, row.ingredientId);
      }
    }
  }
}

const order = ['category', 'ingredient', 'recipe', 'stock', 'staple', 'favourite', 'feedback', 'event'];
function priority(row: RemoteRow) {
  const index = order.indexOf(row.kind);
  // Delete obsolete dependents first and old catalogue entries last, after
  // surviving recipes have moved to their new parents.
  return row.value ? index : index < 2 ? 10 : -index;
}

// Caller owns a checked account transaction. No local repository writes here.
export async function applyRows(db: Database, rows: RemoteRow[], force = false) {
  const incoming: RemoteRow[] = [];
  for (const row of rows) {
    const state = await db.getFirstAsync<{ server_version: number }>(
      'SELECT server_version FROM sync_entity_state WHERE kind=? AND entity_key=?', row.kind, row.key);
    if (!force && state && state.server_version >= row.version) continue;
    incoming.push(row);
    if (row.kind === 'ingredient' || row.kind === 'category') {
      // Free names while applying swaps and delete/recreate sequences.
      const table = row.kind === 'category' ? 'categories' : 'ingredients';
      await db.runAsync(`UPDATE ${table} SET name=? WHERE sync_id=?`, uuid.v4(), row.key);
    }
  }
  for (const row of incoming.sort((a, b) => priority(a) - priority(b))) {
    if (row.value) await write(db, row);
    else await remove(db, row);
    await db.runAsync(`INSERT INTO sync_entity_state(kind,entity_key,server_version,deleted) VALUES(?,?,?,?)
      ON CONFLICT(kind,entity_key) DO UPDATE SET server_version=excluded.server_version,deleted=excluded.deleted`,
    row.kind, row.key, row.version, Number(!row.value));
  }
  if (incoming.some(r => r.kind === 'event' || r.kind === 'feedback')) {
    await db.execAsync('UPDATE sync_profile SET training_generation=training_generation+1');
  }
  return incoming.length > 0;
}
