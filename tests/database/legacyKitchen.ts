import type { Database } from '@/database/connection';

// Populate old schemas with their original columns. Current repositories
// require an initialized v8 file and must never silently skip sync metadata.
export async function legacyRecipe(
  db: Database, name: string, ingredient = 'rice', quantity = 150, unit = 'g', categoryId = 1,
) {
  await db.runAsync('INSERT OR IGNORE INTO ingredients(name) VALUES (?)', ingredient);
  const { lastInsertRowId } = await db.runAsync(
    "INSERT INTO recipes(name, category_id, instructions) VALUES (?, ?, 'Steam until tender.')", name, categoryId,
  );
  await db.runAsync(
    'INSERT INTO recipe_ingredients SELECT ?, id, ?, ? FROM ingredients WHERE name = ?',
    lastInsertRowId, quantity, unit, ingredient,
  );
  return lastInsertRowId;
}

export async function legacyEvent(db: Database, id: number, cookedAt: number) {
  const event = await db.runAsync(
    `INSERT INTO cooking_events(cooked_at, kind, source, surprise, category_filtered)
     VALUES (?, 'dish', 'recipe', 0, 0)`, cookedAt,
  );
  await db.runAsync(
    `INSERT INTO cooking_event_recipes SELECT ?, r.id, r.name, c.id, c.name
     FROM recipes r JOIN categories c ON r.category_id = c.id WHERE r.id = ?`, event.lastInsertRowId, id,
  );
  return event.lastInsertRowId;
}
