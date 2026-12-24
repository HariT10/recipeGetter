import { afterEach, beforeEach, expect, test } from '@jest/globals';

import { initializeDatabase } from '@/database/migrations';
import type { RecipeInput, Unit } from '@/domain/models';
import { categories } from '@/repositories/categories';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
let categoryId: number;
let ingredientId: number;
let recipe: RecipeInput;

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
  categoryId = await categories.create(db, 'Side');
  ingredientId = await ingredients.create(db, 'Rice');
  recipe = {
    name: 'Rice bowl',
    categoryId,
    ingredients: [{ ingredientId, quantity: 150, unit: 'g' }],
  };
});

afterEach(() => db.sqlite.close());

test('custom category renames preserve assignments and reassignment permits deletion', async () => {
  const [base] = await categories.list(db);
  expect(await categories.rename(db, base.id, 'Starter')).toBe(false);
  expect(await categories.remove(db, base.id)).toBe(false);
  const id = await recipes.create(db, recipe);
  expect(await categories.rename(db, categoryId, '  Light sides ')).toBe(true);
  expect(await categories.get(db, categoryId)).toEqual({ id: categoryId, name: 'Light sides', isDefault: false });
  expect(await recipes.list(db, categoryId)).toMatchObject([{ id }]);
  expect(await recipes.update(db, id, { ...recipe, categoryId: base.id })).toBe(true);
  expect(await recipes.list(db, categoryId)).toEqual([]);
  expect(await categories.remove(db, categoryId)).toBe(true);
  expect(await categories.get(db, categoryId)).toBeNull();
});

test('ingredient writes bind quotes and SQL punctuation as data', async () => {
  const name = "chef's mix'); drop table recipes; --";
  expect(await ingredients.rename(db, ingredientId, name)).toBe(true);
  expect(await ingredients.get(db, ingredientId)).toEqual({ id: ingredientId, name });
  expect(await ingredients.list(db)).toContainEqual({ id: ingredientId, name });
  expect(await recipes.list(db)).toEqual([]);
  expect(await ingredients.remove(db, ingredientId)).toBe(true);
  expect(await ingredients.remove(db, ingredientId)).toBe(false);
  expect(await ingredients.get(db, ingredientId)).toBeNull();
});

test('inventory distinguishes absent, unknown, zero, unitless and measured stock', async () => {
  const unknown = { ingredientId, quantity: null, unit: null };
  expect(await inventory.get(db, ingredientId)).toBeNull();
  await inventory.create(db, unknown);
  expect(await inventory.list(db)).toEqual([unknown]);
  await expect(inventory.create(db, unknown)).rejects.toThrow(/unique/i);
  for (const amount of [
    { ingredientId, quantity: 0, unit: 'g' },
    { ingredientId, quantity: 3, unit: null },
    { ingredientId, quantity: 0.25, unit: 'kg' },
    unknown,
  ] as const) {
    expect(await inventory.update(db, amount)).toBe(true);
    expect(await inventory.get(db, ingredientId)).toEqual(amount);
  }
  await expect(inventory.update(db, { ingredientId, quantity: -1, unit: 'g' })).rejects.toThrow();
  expect(await inventory.get(db, ingredientId)).toEqual(unknown);
  expect(await inventory.remove(db, ingredientId)).toBe(true);
  expect(await inventory.update(db, unknown)).toBe(false);
  expect(await inventory.list(db)).toEqual([]);
});

test('pantry settings can be added, disabled and removed independently of stock', async () => {
  const entry = { ingredientId, enabled: true };
  const stock = { ingredientId, quantity: 1, unit: 'kg' } as const;
  await inventory.create(db, stock);
  await pantryStaples.create(db, entry);
  expect(await pantryStaples.list(db)).toContainEqual(entry);
  await expect(pantryStaples.create(db, entry)).rejects.toThrow(/unique/i);
  expect(await pantryStaples.update(db, { ingredientId, enabled: false })).toBe(true);
  expect(await pantryStaples.get(db, ingredientId)).toEqual({ ingredientId, enabled: false });
  expect(await pantryStaples.remove(db, ingredientId)).toBe(true);
  expect(await pantryStaples.get(db, ingredientId)).toBeNull();
  expect(await inventory.get(db, ingredientId)).toEqual(stock);
});

test('editing a recipe replaces its lines and optional instructions atomically', async () => {
  const id = await recipes.create(db, recipe);
  expect(await recipes.get(db, id)).toEqual({ id, ...recipe, instructions: null });
  const egg = await ingredients.create(db, 'Egg');
  const water = await ingredients.create(db, 'Water');
  const updated: RecipeInput = {
    name: "Sam's eggs",
    instructions: 'Boil the water.\nAdd the eggs.',
    categoryId,
    ingredients: [
      { ingredientId: egg, quantity: 2, unit: 'count' },
      { ingredientId: water, quantity: 0.5, unit: 'L' },
    ],
  };
  expect(await recipes.update(db, id, updated)).toBe(true);
  expect(await recipes.get(db, id)).toEqual({ ...updated, id });
  expect(await recipes.update(db, id, recipe)).toBe(true);
  expect(await recipes.get(db, id)).toEqual({ ...recipe, instructions: null, id });
  expect(await recipes.remove(db, id)).toBe(true);
  expect(await recipes.update(db, id, updated)).toBe(false);
  expect(await recipes.list(db)).toEqual([]);
});

const units: Unit[] = ['g', 'kg', 'ml', 'L', 'count'];
test.each(units)('round trips the exact unit %s on both kinds of amounts', async (unit) => {
  const item = { ingredientId, quantity: 1, unit };
  await inventory.create(db, item);
  const id = await recipes.create(db, { ...recipe, ingredients: [item] });
  expect(await inventory.get(db, ingredientId)).toEqual(item);
  expect((await recipes.get(db, id))?.ingredients).toEqual([item]);
});

test('rejects an empty recipe and rolls back a duplicate line during creation', async () => {
  await expect(recipes.create(db, { ...recipe, name: '  ' })).rejects.toThrow(/name/i);
  await expect(recipes.create(db, { ...recipe, ingredients: [] })).rejects.toThrow(/at least one/i);
  await expect(recipes.create(db, {
    ...recipe, ingredients: [...recipe.ingredients, ...recipe.ingredients],
  })).rejects.toThrow(/unique/i);
  expect(await recipes.list(db)).toEqual([]);
  expect(await db.getAllAsync('SELECT * FROM recipe_ingredients')).toEqual([]);
});

test.each([0, -1, NaN, Infinity])('an invalid recipe quantity %p leaves no parent row', async (quantity) => {
  await expect(recipes.create(db, {
    ...recipe, ingredients: [{ ingredientId, quantity, unit: 'g' }],
  })).rejects.toThrow(/positive|finite/i);
  expect(await recipes.list(db)).toEqual([]);
});

test('a failing second line restores the old recipe without rolling back a concurrent inventory write', async () => {
  const id = await recipes.create(db, recipe);
  const previous = await recipes.get(db, id);
  const item = { ingredientId, quantity: 1, unit: 'kg' } as const;
  const edit = recipes.update(db, id, {
    ...recipe,
    name: 'Changed',
    ingredients: [item, { ...item, ingredientId: 999 }],
  });
  const stockWrite = inventory.create(db, item);
  const read = recipes.get(db, id);
  await expect(edit).rejects.toThrow(/foreign key/i);
  await stockWrite;
  expect(await read).toEqual(previous);
  expect(await inventory.get(db, ingredientId)).toEqual(item);
});

test('overlapping recipe saves keep separate parent IDs and lines', async () => {
  const second = await ingredients.create(db, 'Beans');
  const other = { ingredientId: second, quantity: 100, unit: 'g' } as const;
  const [a, b] = await Promise.all([
    recipes.create(db, recipe),
    recipes.create(db, { ...recipe, name: 'Beans', ingredients: [other] }),
  ]);
  expect(a).not.toBe(b);
  expect((await recipes.get(db, a))?.ingredients).toEqual(recipe.ingredients);
  expect((await recipes.get(db, b))?.ingredients).toEqual([other]);
});
