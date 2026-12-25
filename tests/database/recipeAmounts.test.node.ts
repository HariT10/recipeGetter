import { expect, test } from '@jest/globals';

import { initializeDatabase, migrations } from '@/database/migrations';
import { reviewDeductions } from '@/domain/deductions';
import { createMatcher } from '@/domain/ingredientMatching';
import { describeStock } from '@/domain/kitchen';
import { previewIngredients } from '@/domain/pasteIngredients';
import { makeDraft, validateDraft } from '@/domain/recipeForm';
import { parseDecimal } from '@/domain/validation';
import { previewCooking } from '@/repositories/deductions';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { recipes } from '@/repositories/recipes';

import { legacyRecipe } from './legacyKitchen';
import { NodeDatabase } from './nodeDatabase';

test('fractions, mixed numbers and invalid inputs', () => {
  expect(['1/2', '1/4', '3/4', '1 1/2', '¼', '½', '¾', '1½'].map(parseDecimal))
    .toEqual([0.5, 0.25, 0.75, 1.5, 0.25, 0.5, 0.75, 1.5]);
  for (const bad of ['1/0', '/2', '1/', '1//2', '-1/2', '1 3/2', '1/2/3']) expect(parseDecimal(bad)).toBeNull();
  expect(describeStock({ ingredientId: 1, quantity: 1, unit: 'count' })).toBe('1 piece');
});

test('paste normalizes units and catalogue names, flags ambiguous or duplicate lines', () => {
  const text = '500g chicken\n2 onions\n3 tomatoes\n1 cup coconut milk\n2 tablespoons curry powder\n1/2 tsp turmeric\nSalt to taste';
  const { lines, errors } = previewIngredients(text, [], [{ id: 1, name: 'onion' }]);
  expect(errors).toEqual([]);
  expect(lines.map(line => line.unit)).toEqual(['g', 'count', 'count', 'cup', 'tbsp', 'tsp', 'To taste']);
  expect(lines[1].name).toBe('onion');
  expect(lines[5].amount).toBe('0.5');
  expect(previewIngredients('2 oz butter\n1/0 tsp rice\n2 onions\nPepper as needed\n1 pinch pepper',
    [{ ...lines[1], key: 0 }], []).errors).toHaveLength(4);
});

test('v7 preserves measured lines and matches flexible lines by presence without deducting them', async () => {
  const db = new NodeDatabase();
  try {
    for (const migrate of migrations.slice(0, 6)) await migrate(db);
    await db.execAsync('PRAGMA user_version=6');
    const measured = await legacyRecipe(db, 'Rice', 'salt', 1, 'pinch');
    await initializeDatabase(db);
    expect((await recipes.get(db, measured))?.ingredients[0]).toMatchObject({ quantity: 1, unit: 'pinch' });
    const id = await recipes.create(db, { name: 'Curry', categoryId: 2,
      ingredients: [{ name: 'salt', quantity: null, unit: 'To taste' }] });
    const draft = makeDraft(await recipes.get(db, id), await ingredients.list(db));
    expect(validateDraft(draft).input?.ingredients[0]).toEqual({ name: 'salt', quantity: null, unit: 'To taste' });
    const dishes = await recipes.listForRecommendations(db);
    const curry = dishes.filter(d => d.id === id);
    const ingredientId = curry[0].ingredients[0].ingredientId;
    for (const ingredientIds of [[], [ingredientId]]) {
      expect(createMatcher(dishes, { type: 'quick', ingredientIds }, [])(curry).status)
        .toBe(ingredientIds.length ? 'READY' : 'NEAR_MATCH');
    }
    await inventory.create(db, { ingredientId, quantity: 0, unit: 'pinch' });
    expect(createMatcher(dishes, { type: 'kitchen', inventory: await inventory.list(db) }, [])(curry).status).toBe('NEAR_MATCH');
    await inventory.update(db, { ingredientId, quantity: 2, unit: 'pinch' });
    const preview = await previewCooking(db, { kind: 'meal', recipeIds: [measured, id], source: 'kitchen',
      surprise: false, categoryFiltered: false });
    const review = reviewDeductions(preview.lines);
    expect(review.deductions.map(row => row.remaining)).toEqual([1]);
    expect(review.rows.some(row => row.status === 'skipped')).toBe(true);
  } finally {
    db.sqlite.close();
  }
});
