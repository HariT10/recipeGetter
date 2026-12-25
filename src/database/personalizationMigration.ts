import type { Database } from './connection';

// Version 3. The migration runner already holds the write transaction.
// SQLite can reuse a deleted INTEGER PRIMARY KEY. Retain the original IDs and
// prevent a future recipe from inheriting another dish's cooking history.
export async function addPersonalization(db: Database) {
  await db.execAsync(`
    CREATE TABLE recipes_v3 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0 AND name = trim(name)),
      category_id INTEGER NOT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      instructions TEXT
    ) STRICT;
    INSERT INTO recipes_v3 (id, name, category_id, instructions)
      SELECT id, name, category_id, instructions FROM recipes;

    CREATE TABLE recipe_ingredients_v3 (
      recipe_id INTEGER NOT NULL REFERENCES recipes_v3(id) ON UPDATE CASCADE ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      quantity REAL NOT NULL CHECK (quantity > 0 AND quantity <= 1.7976931348623157e308),
      unit TEXT NOT NULL CHECK (unit IN ('g', 'kg', 'ml', 'L', 'count')),
      PRIMARY KEY (recipe_id, ingredient_id)
    ) STRICT, WITHOUT ROWID;
    INSERT INTO recipe_ingredients_v3 (recipe_id, ingredient_id, quantity, unit)
      SELECT recipe_id, ingredient_id, quantity, unit FROM recipe_ingredients;

    DROP TABLE recipe_ingredients;
    DROP TABLE recipes;
    ALTER TABLE recipes_v3 RENAME TO recipes;
    ALTER TABLE recipe_ingredients_v3 RENAME TO recipe_ingredients;
    CREATE INDEX recipes_by_category ON recipes(category_id);
    CREATE INDEX recipes_by_ingredient ON recipe_ingredients(ingredient_id);

    CREATE TABLE cooking_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cooked_at INTEGER NOT NULL CHECK (cooked_at BETWEEN 0 AND 8640000000000000),
      kind TEXT NOT NULL CHECK (kind IN ('dish', 'meal')),
      source TEXT NOT NULL CHECK (source IN ('recipe', 'kitchen', 'quick')),
      surprise INTEGER NOT NULL CHECK (surprise IN (0, 1)),
      category_filtered INTEGER NOT NULL CHECK (category_filtered IN (0, 1)),
      CHECK (source <> 'recipe' OR (kind = 'dish' AND surprise = 0 AND category_filtered = 0)),
      CHECK (kind <> 'meal' OR category_filtered = 1)
    ) STRICT;
    CREATE INDEX cooking_events_by_date ON cooking_events(cooked_at DESC, id DESC);

    -- The recipe and category values describe the event and survive catalogue deletion.
    CREATE TABLE cooking_event_recipes (
      event_id INTEGER NOT NULL REFERENCES cooking_events(id) ON DELETE CASCADE,
      recipe_id INTEGER NOT NULL CHECK (recipe_id > 0),
      recipe_name TEXT NOT NULL CHECK (length(trim(recipe_name)) > 0),
      category_id INTEGER NOT NULL CHECK (category_id > 0),
      category_name TEXT NOT NULL CHECK (length(trim(category_name)) > 0),
      PRIMARY KEY (event_id, recipe_id),
      UNIQUE (event_id, category_id)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX cooked_by_recipe ON cooking_event_recipes(recipe_id, event_id);

    CREATE TABLE favourite_recipes (
      recipe_id INTEGER PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE ON UPDATE CASCADE,
      created_at INTEGER NOT NULL CHECK (created_at BETWEEN 0 AND 8640000000000000)
    ) STRICT, WITHOUT ROWID;

    CREATE TABLE recommendation_feedback (
      target_key TEXT PRIMARY KEY CHECK (target_key GLOB 'dish:[0-9]*' OR target_key GLOB 'meal:[0-9]*'),
      rating TEXT NOT NULL CHECK (rating IN ('like', 'dislike')),
      updated_at INTEGER NOT NULL CHECK (updated_at BETWEEN 0 AND 8640000000000000)
    ) STRICT, WITHOUT ROWID;

    CREATE TABLE feedback_recipes (
      target_key TEXT NOT NULL REFERENCES recommendation_feedback(target_key) ON DELETE CASCADE,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE ON UPDATE RESTRICT,
      PRIMARY KEY (target_key, recipe_id)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX feedback_by_recipe ON feedback_recipes(recipe_id);

    -- A deleted member invalidates the whole target, never a smaller meal.
    CREATE TRIGGER remove_recipe_feedback BEFORE DELETE ON recipes
    BEGIN
      DELETE FROM recommendation_feedback WHERE target_key IN
        (SELECT target_key FROM feedback_recipes WHERE recipe_id = OLD.id);
    END;
  `);
  if (await db.getFirstAsync('PRAGMA foreign_key_check')) throw new Error('Invalid data after migration.');
}
