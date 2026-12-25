import { afterEach, beforeEach, expect, test } from '@jest/globals';

import { initializeDatabase } from '@/database/migrations';
import type { NamedRecipeInput } from '@/domain/models';
import { ingredients } from '@/repositories/ingredients';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
const dish: NamedRecipeInput = {
  categoryId: 1,
  name: 'Rice',
  ingredients: [
    { name: '  SALT ', quantity: 1, unit: 'g' },
    { name: 'brown rice', quantity: 150, unit: 'g' },
  ],
};

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
});

afterEach(() => db.sqlite.close());

test('saving by name reuses existing IDs, creates new ones and refreshes card counts', async () => {
  const salt = await ingredients.findByName(db, 'salt');
  const id = await recipes.create(db, dish);
  expect((await recipes.get(db, id))?.ingredients[0].ingredientId).toBe(salt?.id);
  expect(await ingredients.findByName(db, 'brown rice')).toBeTruthy();
  expect(await recipes.listCards(db)).toEqual([{ id, name: 'Rice', categoryId: 1, ingredientCount: 2 }]);
  await recipes.update(db, id, { ...dish, ingredients: [dish.ingredients[0]] });
  expect(await recipes.listCards(db)).toMatchObject([{ id, ingredientCount: 1 }]);
});

test('a failed recipe edit leaves the old lines intact and no unused new ingredient', async () => {
  const id = await recipes.create(db, dish);
  const original = await recipes.get(db, id);
  const line = { name: 'Dry peas', quantity: 100, unit: 'g' } as const;
  await expect(recipes.update(db, id, {
    ...dish, name: 'Peas', ingredients: [line, { ...line, name: ' DRY  PEAS ' }],
  })).rejects.toThrow(/unique/i);
  expect(await ingredients.findByName(db, 'dry peas')).toBeNull();
  expect(await recipes.get(db, id)).toEqual(original);
});
