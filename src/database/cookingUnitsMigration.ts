import type { Database } from './connection';

// Version 4. SQLite needs replacement tables to widen the unit CHECKs.
// Both are child tables. Keep all parent IDs and the original amounts intact.
export async function addCookingUnits(db: Database) {
  await db.execAsync(`
    CREATE TABLE recipe_ingredients_v4 (
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON UPDATE CASCADE ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      quantity REAL NOT NULL CHECK (quantity > 0 AND quantity <= 1.7976931348623157e308),
      unit TEXT NOT NULL CHECK (unit IN ('g', 'kg', 'ml', 'L', 'count', 'cup', 'tbsp', 'tsp', 'pinch')),
      PRIMARY KEY (recipe_id, ingredient_id)
    ) STRICT, WITHOUT ROWID;
    INSERT INTO recipe_ingredients_v4 (recipe_id, ingredient_id, quantity, unit)
      SELECT recipe_id, ingredient_id, quantity, unit FROM recipe_ingredients;

    CREATE TABLE inventory_v4 (
      ingredient_id INTEGER PRIMARY KEY REFERENCES ingredients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      quantity REAL CHECK (quantity IS NULL OR quantity BETWEEN 0 AND 1.7976931348623157e308),
      unit TEXT CHECK (unit IN ('g', 'kg', 'ml', 'L', 'count', 'cup', 'tbsp', 'tsp', 'pinch')),
      CHECK (quantity IS NOT NULL OR unit IS NULL)
    ) STRICT, WITHOUT ROWID;
    INSERT INTO inventory_v4 (ingredient_id, quantity, unit)
      SELECT ingredient_id, quantity, unit FROM inventory;

    DROP TABLE recipe_ingredients;
    DROP TABLE inventory;
    ALTER TABLE recipe_ingredients_v4 RENAME TO recipe_ingredients;
    ALTER TABLE inventory_v4 RENAME TO inventory;
    CREATE INDEX recipes_by_ingredient ON recipe_ingredients(ingredient_id);
  `);
  if (await db.getFirstAsync('PRAGMA foreign_key_check')) throw new Error('Invalid data after unit migration.');
}
