import { transaction, type Database } from './connection';
import { addCookingUnits } from './cookingUnitsMigration';
import { addDeductions } from './deductionMigration';
import { addPersonalization } from './personalizationMigration';

export const databaseName = 'recipe-getter.db';

async function createKitchen(db: Database) {
  await db.execAsync(`
    CREATE TABLE categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE
        CHECK (length(trim(name)) > 0 AND name = trim(name)),
      is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1))
    ) STRICT;

    CREATE TABLE recipes (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0 AND name = trim(name)),
      category_id INTEGER NOT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      instructions TEXT
    ) STRICT;
    CREATE INDEX recipes_by_category ON recipes(category_id);

    CREATE TABLE ingredients (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE
        CHECK (length(name) > 0 AND name = trim(name) AND instr(name, '  ') = 0
          AND instr(name, char(9)) = 0 AND instr(name, char(10)) = 0
          AND instr(name, char(13)) = 0 AND instr(name, char(0)) = 0)
    ) STRICT;

    CREATE TABLE recipe_ingredients (
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON UPDATE CASCADE ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      quantity REAL NOT NULL CHECK (quantity > 0 AND quantity <= 1.7976931348623157e308),
      unit TEXT NOT NULL CHECK (unit IN ('g', 'kg', 'ml', 'L', 'count')),
      PRIMARY KEY (recipe_id, ingredient_id)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX recipes_by_ingredient ON recipe_ingredients(ingredient_id);

    CREATE TABLE inventory (
      ingredient_id INTEGER PRIMARY KEY REFERENCES ingredients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      quantity REAL CHECK (quantity IS NULL OR quantity BETWEEN 0 AND 1.7976931348623157e308),
      unit TEXT CHECK (unit IN ('g', 'kg', 'ml', 'L', 'count')),
      CHECK (quantity IS NOT NULL OR unit IS NULL)
    ) STRICT, WITHOUT ROWID;
  `);

  for (const name of ['Base', 'Meat Dish', 'Veggie Dish']) {
    await db.runAsync('INSERT INTO categories (name, is_default) VALUES (?, 1)', name);
  }
}

async function addPantryStaples(db: Database) {
  await db.execAsync(`
    CREATE TABLE pantry_staples (
      ingredient_id INTEGER PRIMARY KEY REFERENCES ingredients(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
    ) STRICT, WITHOUT ROWID;
  `);

  for (const name of ['salt', 'black pepper', 'sugar', 'cooking oil', 'cumin', 'turmeric', 'paprika']) {
    await db.runAsync('INSERT INTO ingredients (name) VALUES (?) ON CONFLICT(name) DO NOTHING', name);
    await db.runAsync(
      'INSERT INTO pantry_staples (ingredient_id) SELECT id FROM ingredients WHERE name = ?',
      name,
    );
  }
}

async function addRecipePhotos(db: Database) {
  await db.execAsync(`
    CREATE TABLE recipe_photos (
      recipe_id INTEGER PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE ON UPDATE CASCADE,
      file_key TEXT NOT NULL UNIQUE,
      jpeg TEXT
    ) STRICT;
  `);
}

// Append new versions. Never reorder or rerun previously applied migrations.
export const migrations = [createKitchen, addPantryStaples, addPersonalization, addCookingUnits, addDeductions, addRecipePhotos] as const;

export async function initializeDatabase(db: Database): Promise<void> {
  // Foreign keys must be enabled on this connection before BEGIN.
  await db.execAsync('PRAGMA foreign_keys = ON');
  const state = await db.getFirstAsync<{ foreign_keys: number }>('PRAGMA foreign_keys');
  if (state?.foreign_keys !== 1) {
    throw new Error('SQLite foreign key enforcement is unavailable.');
  }

  await transaction(db, async () => {
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    if (!version || version.user_version < 0 || version.user_version > migrations.length) {
      throw new Error('Unsupported database version. The database has been left unchanged.');
    }
    for (let index = version.user_version; index < migrations.length; index++) {
      await migrations[index](db);
      // SQLite pragmas cannot bind values. The version comes only from the migration list.
      await db.execAsync(`PRAGMA user_version = ${index + 1}`);
    }
  });
}
