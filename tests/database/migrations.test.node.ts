import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeDatabase, migrations } from '@/database/migrations';
import { categories } from '@/repositories/categories';
import { cookingHistory } from '@/repositories/cookingHistory';
import { previewCooking } from '@/repositories/deductions';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';

import { legacyEvent, legacyRecipe } from './legacyKitchen';
import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;

beforeEach(() => {
  db = new NodeDatabase();
});

afterEach(() => {
  db.sqlite.close();
});

test('initializes all application tables, foreign keys, default categories and enabled pantry items', async () => {
  expect(await db.getFirstAsync('PRAGMA foreign_keys')).toEqual({ foreign_keys: 0 });
  await initializeDatabase(db);
  expect(await db.getFirstAsync('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
  const tables = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  expect(tables.map((row) => row.name)).toEqual([
    'categories', 'cooking_deductions', 'cooking_event_recipes', 'cooking_events', 'cooking_requests',
    'favourite_recipes', 'feedback_recipes',
    'ingredients', 'inventory', 'pantry_staples', 'recipe_ingredients', 'recipe_photos', 'recipes', 'recommendation_feedback',
    'sync_conflicts', 'sync_entity_state', 'sync_outbox', 'sync_outbox_keys', 'sync_photo_transfers', 'sync_profile',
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
  // Simulate a default removed before the repository protected built-in staples.
  await db.runAsync('DELETE FROM pantry_staples WHERE ingredient_id = ?', pepper.ingredientId);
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
  const ingredientId = (await db.runAsync("INSERT INTO ingredients(name) VALUES ('salt')")).lastInsertRowId;
  const stock = { ingredientId, quantity: 20, unit: 'g' } as const;
  await db.runAsync('INSERT INTO inventory VALUES (?, ?, ?)', ingredientId, stock.quantity, stock.unit);
  const id = await legacyRecipe(db, 'Seasoning', 'salt', 20);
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

async function versionThreeKitchen() {
  await db.execAsync('PRAGMA foreign_keys = ON');
  for (const migrate of migrations.slice(0, 3)) await migrate(db);
  await db.execAsync('PRAGMA user_version = 3');
  const rice = (await db.runAsync("INSERT INTO ingredients(name) VALUES ('rice')")).lastInsertRowId;
  await db.execAsync(`
    INSERT INTO ingredients(name) VALUES ('water');
    INSERT INTO inventory SELECT id, 1.25, 'kg' FROM ingredients WHERE name = 'rice';
    INSERT INTO inventory SELECT id, NULL, NULL FROM ingredients WHERE name = 'water';
    INSERT INTO inventory SELECT id, 0, NULL FROM ingredients WHERE name = 'salt';
  `);
  const recipe = await legacyRecipe(db, 'Steamed rice', 'rice', 125.5);
  return { rice, recipe };
}

test('version 4 widens both unit constraints while preserving the kitchen, links and history', async () => {
  const { rice, recipe } = await versionThreeKitchen();
  await legacyEvent(db, recipe, 100);
  await db.runAsync('INSERT INTO favourite_recipes VALUES (?, 101)', recipe);
  await db.runAsync("INSERT INTO recommendation_feedback VALUES (?, 'like', 102)", 'dish:' + recipe);
  await db.runAsync('INSERT INTO feedback_recipes VALUES (?, ?)', 'dish:' + recipe, recipe);
  const read = () => Promise.all([
    recipes.get(db, recipe), ingredients.list(db), inventory.list(db), pantryStaples.list(db),
    cookingHistory.list(db), favourites.list(db), feedback.list(db),
  ]);
  const before = await read();
  await expect(db.runAsync("UPDATE recipe_ingredients SET unit = 'cup'")).rejects.toThrow(/check/i);
  await initializeDatabase(db);
  await initializeDatabase(db);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await read()).toEqual(before);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
  expect(await db.getFirstAsync("PRAGMA index_info('recipes_by_ingredient')")).toMatchObject({ name: 'ingredient_id' });
  await db.runAsync("UPDATE recipe_ingredients SET unit = 'cup'");
  await inventory.update(db, { ingredientId: rice, quantity: 2.5, unit: 'tbsp' });
  expect((await recipes.get(db, recipe))?.ingredients[0].unit).toBe('cup');
  expect(await inventory.get(db, rice)).toMatchObject({ quantity: 2.5, unit: 'tbsp' });
});

test('a failed unit migration leaves version 3 data and constraints usable', async () => {
  const { recipe } = await versionThreeKitchen();
  const before = await recipes.get(db, recipe);
  const stock = await inventory.list(db);
  await db.execAsync('CREATE TABLE inventory_v4 (preserve TEXT)');
  await expect(initializeDatabase(db)).rejects.toThrow(/already exists/i);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 3 });
  expect(await recipes.get(db, recipe)).toEqual(before);
  expect(await inventory.list(db)).toEqual(stock);
  expect(await db.getFirstAsync("SELECT name FROM sqlite_schema WHERE name = 'recipe_ingredients_v4'")).toBeNull();
  await expect(db.runAsync("UPDATE recipe_ingredients SET unit = 'pinch'")).rejects.toThrow(/check/i);
});

test('version 5 retains existing events and allows deduction and undo on previously unversioned stock', async () => {
  const { rice, recipe } = await versionThreeKitchen();
  await migrations[3](db);
  await db.execAsync('PRAGMA user_version = 4');
  const input = {
    kind: 'dish', source: 'recipe', recipeIds: [recipe], surprise: false, categoryFiltered: false,
  } as const;
  await legacyEvent(db, recipe, 100);
  const history = await cookingHistory.list(db);
  const stock = await inventory.list(db);
  await initializeDatabase(db);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await db.getAllAsync('SELECT * FROM cooking_deductions')).toEqual([]);
  expect(await inventory.list(db)).toEqual(stock);
  const preview = await previewCooking(db, input);
  const id = await cookingHistory.record(db, input, 200, { preview, deductions: {} });
  expect(await inventory.get(db, rice)).toMatchObject({ quantity: 1.1245, unit: 'kg' });
  await initializeDatabase(db);
  await cookingHistory.undo(db, id, 201);
  expect(await inventory.list(db)).toEqual(stock);
  expect(await cookingHistory.list(db)).toEqual(history);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('a version 5 migration failure rolls back both column additions and stock triggers', async () => {
  await versionThreeKitchen();
  await migrations[3](db);
  await db.execAsync('PRAGMA user_version = 4; CREATE TABLE cooking_deductions (preserve TEXT)');
  const stock = await inventory.list(db);
  await expect(initializeDatabase(db)).rejects.toThrow(/already exists/i);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 4 });
  expect(await db.getAllAsync("SELECT name FROM sqlite_schema WHERE name = 'stock_inserted'")).toEqual([]);
  expect(await db.getAllAsync("SELECT name FROM pragma_table_info('inventory') WHERE name = 'revision'")).toEqual([]);
  expect(await db.getAllAsync("SELECT name FROM pragma_table_info('cooking_events') WHERE name = 'request_id'")).toEqual([]);
  expect(await inventory.list(db)).toEqual(stock);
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
