import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeDatabase, migrations } from '@/database/migrations';
import { categories } from '@/repositories/categories';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;

beforeEach(() => {
  db = new NodeDatabase();
});

afterEach(() => {
  db.sqlite.close();
});

test('initializes six tables, foreign keys, default categories and enabled pantry items', async () => {
  expect(await db.getFirstAsync('PRAGMA foreign_keys')).toEqual({ foreign_keys: 0 });
  await initializeDatabase(db);
  expect(await db.getFirstAsync('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
  const tables = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
  );
  expect(tables.map((row) => row.name)).toEqual([
    'categories', 'ingredients', 'inventory', 'pantry_staples', 'recipe_ingredients', 'recipes',
  ]);
  const defaults = await categories.list(db);
  expect(defaults.map((item) => item.name)).toEqual(['Base', 'Meat Dish', 'Veggie Dish']);
  expect(defaults.every((item) => item.isDefault)).toBe(true);
  expect((await ingredients.list(db)).map((item) => item.name)).toEqual([
    'black pepper', 'cooking oil', 'cumin', 'paprika', 'salt', 'sugar', 'turmeric',
  ]);
  expect(await pantryStaples.list(db)).toEqual(
    (await ingredients.list(db)).map(({ id }) => ({ ingredientId: id, enabled: true }))
      .sort((a, b) => a.ingredientId - b.ingredientId),
  );
  expect(await inventory.list(db)).toEqual([]);
});

test('repeated initialization preserves disabled and removed defaults and custom data', async () => {
  await initializeDatabase(db);
  const [salt, pepper] = await pantryStaples.list(db);
  await pantryStaples.update(db, { ...salt, enabled: false });
  await pantryStaples.remove(db, pepper.ingredientId);
  await ingredients.rename(db, pepper.ingredientId, 'peppercorns');
  const categoryId = await categories.create(db, 'Desserts');
  const before = await pantryStaples.list(db);
  await initializeDatabase(db);
  await initializeDatabase(db);
  expect(await pantryStaples.list(db)).toEqual(before);
  expect(await ingredients.findByName(db, 'black pepper')).toBeNull();
  expect(await categories.get(db, categoryId)).toMatchObject({ name: 'Desserts' });
  expect(await categories.list(db)).toHaveLength(4);
});

test('upgrades version 1 without replacing an existing spice, stock or recipe', async () => {
  await migrations[0](db);
  await db.execAsync('PRAGMA user_version = 1');
  const ingredientId = await ingredients.create(db, 'Salt');
  const stock = { ingredientId, quantity: 20, unit: 'g' } as const;
  await inventory.create(db, stock);
  const id = await recipes.create(db, {
    name: 'Seasoning', categoryId: (await categories.list(db))[0].id, ingredients: [stock],
  });
  const before = await recipes.get(db, id);
  await initializeDatabase(db);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await recipes.get(db, id)).toEqual(before);
  expect(await inventory.get(db, ingredientId)).toEqual(stock);
  expect(await pantryStaples.get(db, ingredientId)).toEqual({ ingredientId, enabled: true });
  expect(await ingredients.list(db)).toHaveLength(7);
});

test('a migration collision rolls back pending schema, seeds and version without dropping data', async () => {
  await db.execAsync("CREATE TABLE pantry_staples (note TEXT); INSERT INTO pantry_staples VALUES ('keep');");
  await expect(initializeDatabase(db)).rejects.toThrow(/already exists/i);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 0 });
  expect(await db.getAllAsync('SELECT * FROM pantry_staples')).toEqual([{ note: 'keep' }]);
  expect(await db.getFirstAsync("SELECT name FROM sqlite_schema WHERE name = 'categories'")).toBeNull();
  expect(db.sqlite.isTransaction).toBe(false);
});

test('refuses to downgrade a newer database', async () => {
  await db.execAsync('PRAGMA user_version = 9999');
  await expect(initializeDatabase(db)).rejects.toThrow(/unsupported database version/i);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 9999 });
  expect(await db.getAllAsync("SELECT * FROM sqlite_schema WHERE type = 'table'")).toEqual([]);
});

test('stops before migrating if SQLite cannot enable foreign keys inside an existing transaction', async () => {
  await db.execAsync('BEGIN');
  try {
    await expect(initializeDatabase(db)).rejects.toThrow(/foreign key enforcement/i);
    expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 0 });
    expect(await db.getAllAsync("SELECT * FROM sqlite_schema WHERE type = 'table'")).toEqual([]);
  } finally {
    await db.execAsync('ROLLBACK');
  }
});

test('persists stock on disk and enables foreign keys again after closing and reopening', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'recipe-getter-'));
  const path = join(folder, 'kitchen.db');
  let file = new NodeDatabase(path);
  try {
    await initializeDatabase(file);
    const ingredientId = await ingredients.create(file, 'Rice');
    const stock = { ingredientId, quantity: 2.5, unit: 'kg' } as const;
    await inventory.create(file, stock);
    file.sqlite.close();
    file = new NodeDatabase(path);
    await initializeDatabase(file);
    expect(await inventory.get(file, ingredientId)).toEqual(stock);
    await expect(ingredients.remove(file, ingredientId)).rejects.toThrow(/foreign key/i);
  } finally {
    file.sqlite.close();
    unlinkSync(path);
    rmdirSync(folder);
  }
});
