import { afterEach, beforeEach, expect, test } from '@jest/globals';

import { initializeDatabase } from '@/database/migrations';
import { categories } from '@/repositories/categories';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
let categoryId: number;
let ingredientId: number;
let recipeId: number;

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
  categoryId = await categories.create(db, 'Lunch');
  ingredientId = await ingredients.create(db, 'Rice');
  recipeId = await recipes.create(db, {
    name: 'Steamed rice', categoryId, ingredients: [{ ingredientId, quantity: 100, unit: 'g' }],
  });
});

afterEach(() => db.sqlite.close());

test('normalizes whitespace, case and Unicode on ingredient creates, lookups and renames', async () => {
  const id = await ingredients.create(db, '  CAFÉ\t  Beans  ');
  expect(await ingredients.findByName(db, 'cafe\u0301 beans')).toEqual({ id, name: 'café beans' });
  await expect(ingredients.create(db, '  RiCe ')).rejects.toThrow(/unique/i);
  await expect(ingredients.create(db, 'cafe\u0301  BEANS')).rejects.toThrow(/unique/i);
  await expect(ingredients.rename(db, id, 'rice')).rejects.toThrow(/unique/i);
  await expect(ingredients.create(db, ' \t\n ')).rejects.toThrow(/name/i);
  expect(await ingredients.get(db, id)).toMatchObject({ name: 'café beans' });
});

test('SQLite rejects duplicate names, whitespace, invalid flags and duplicate links directly', async () => {
  for (const name of ['RICE', ' rice ', '', '  ', 'white  rice', 'red\trice']) {
    await expect(db.runAsync('INSERT INTO ingredients (name) VALUES (?)', name)).rejects.toThrow(/constraint/i);
  }
  await expect(db.runAsync("INSERT INTO categories (name) VALUES ('lunch')")).rejects.toThrow(/unique/i);
  await expect(db.runAsync('UPDATE categories SET is_default = 2')).rejects.toThrow(/check/i);
  await expect(db.runAsync('UPDATE pantry_staples SET enabled = -1')).rejects.toThrow(/check/i);
  await expect(db.runAsync(
    'INSERT INTO recipe_ingredients VALUES (?, ?, 10, ?)', recipeId, ingredientId, 'g',
  )).rejects.toThrow(/unique/i);
});

test.each([0, -0.1, null, Infinity, 'lots'])('SQLite rejects recipe quantity %p', async (amount) => {
  await expect(db.runAsync('UPDATE recipe_ingredients SET quantity = ?', amount)).rejects.toThrow();
  expect((await recipes.get(db, recipeId))?.ingredients[0].quantity).toBe(100);
});

test.each([-1, -0.01, Infinity, 'lots'])('SQLite rejects inventory quantity %p', async (amount) => {
  await expect(db.runAsync(
    'INSERT INTO inventory (ingredient_id, quantity) VALUES (?, ?)', ingredientId, amount,
  )).rejects.toThrow();
  expect(await inventory.list(db)).toEqual([]);
});

test('units are constrained and an unknown stock amount has no unit', async () => {
  await expect(db.runAsync("UPDATE recipe_ingredients SET unit = 'cups'")).rejects.toThrow(/check/i);
  await expect(db.runAsync('UPDATE recipe_ingredients SET unit = NULL')).rejects.toThrow(/not null/i);
  await expect(db.runAsync("INSERT INTO inventory (ingredient_id, quantity, unit) VALUES (?, NULL, 'ml')", ingredientId))
    .rejects.toThrow(/check/i);
  await expect(db.runAsync("INSERT INTO inventory (ingredient_id, quantity, unit) VALUES (?, 1, 'litre')", ingredientId))
    .rejects.toThrow(/check/i);
  await expect(inventory.create(db, { ingredientId, quantity: NaN, unit: null })).rejects.toThrow(/finite/i);
});

test('every foreign key rejects a missing parent', async () => {
  await expect(db.runAsync('UPDATE recipes SET category_id = 999')).rejects.toThrow(/foreign key/i);
  await expect(db.runAsync('UPDATE recipe_ingredients SET recipe_id = 999')).rejects.toThrow(/foreign key/i);
  await expect(db.runAsync('UPDATE recipe_ingredients SET ingredient_id = 999')).rejects.toThrow(/foreign key/i);
  await expect(inventory.create(db, { ingredientId: 999, quantity: null, unit: null })).rejects.toThrow(/foreign key/i);
  await expect(pantryStaples.create(db, { ingredientId: 999, enabled: true })).rejects.toThrow(/foreign key/i);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('in-use categories and ingredients are restricted, including inventory and staple references', async () => {
  await expect(categories.remove(db, categoryId)).rejects.toThrow(/foreign key/i);
  await expect(ingredients.remove(db, ingredientId)).rejects.toThrow(/foreign key/i);
  await recipes.remove(db, recipeId);
  await inventory.create(db, { ingredientId, quantity: null, unit: null });
  await expect(ingredients.remove(db, ingredientId)).rejects.toThrow(/foreign key/i);
  await inventory.remove(db, ingredientId);
  await pantryStaples.create(db, { ingredientId, enabled: false });
  await expect(ingredients.remove(db, ingredientId)).rejects.toThrow(/foreign key/i);
});

test('parent key changes propagate to all dependants', async () => {
  await inventory.create(db, { ingredientId, quantity: null, unit: null });
  await pantryStaples.create(db, { ingredientId, enabled: true });
  await db.runAsync('UPDATE categories SET id = 100 WHERE id = ?', categoryId);
  await db.runAsync('UPDATE ingredients SET id = 200 WHERE id = ?', ingredientId);
  await db.runAsync('UPDATE recipes SET id = 300 WHERE id = ?', recipeId);
  expect(await recipes.get(db, 300)).toMatchObject({ categoryId: 100, ingredients: [{ ingredientId: 200 }] });
  expect(await pantryStaples.get(db, 200)).toMatchObject({ enabled: true });
  expect(await inventory.get(db, 200)).toMatchObject({ quantity: null });
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('recipe deletion removes only its own lines and preserves shared stock, staples and recipes', async () => {
  const stock = { ingredientId, quantity: 2, unit: 'kg' } as const;
  await inventory.create(db, stock);
  await pantryStaples.create(db, { ingredientId, enabled: true });
  const other = await recipes.create(db, { name: 'Rice cakes', categoryId, ingredients: [stock] });
  expect(await recipes.remove(db, recipeId)).toBe(true);
  expect(await recipes.get(db, recipeId)).toBeNull();
  expect(await db.getAllAsync('SELECT recipe_id FROM recipe_ingredients')).toEqual([{ recipe_id: other }]);
  expect((await recipes.get(db, other))?.ingredients).toEqual([stock]);
  expect(await inventory.get(db, ingredientId)).toEqual(stock);
  expect(await pantryStaples.get(db, ingredientId)).toMatchObject({ enabled: true });
  expect(await ingredients.get(db, ingredientId)).toMatchObject({ name: 'rice' });
  expect(await categories.get(db, categoryId)).toMatchObject({ name: 'Lunch' });
});
