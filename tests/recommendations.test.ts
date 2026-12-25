import { expect, jest, test } from '@jest/globals';

import type { Dish, IngredientSource } from '@/domain/ingredientMatching';
import type { InventoryItem, PantryStaple, RecipeIngredient, Unit } from '@/domain/models';
import { recommend, recommendationKey, type Request, surpriseMe } from '@/domain/recommendations';

function need(quantity: number, unit: Unit = 'g', ingredientId = 1): RecipeIngredient {
  return { ingredientId, quantity, unit };
}

function dish(id: number, categoryId: number, ...ingredients: RecipeIngredient[]): Dish {
  return { id, categoryId, name: `Dish ${id}`, ingredients };
}

function stock(quantity: number | null, unit: Unit | null = 'g', ingredientId = 1): InventoryItem {
  return quantity === null ? { ingredientId, quantity, unit: null } : { ingredientId, quantity, unit };
}

const kitchen = (...inventory: InventoryItem[]): IngredientSource => ({ type: 'kitchen', inventory });
const quick = (...ingredientIds: number[]): IngredientSource => ({ type: 'quick', ingredientIds });
const staple = { ingredientId: 1, enabled: true };
const meal: Request = { type: 'meal', categoryIds: [1, 2] };
const rice = dish(1, 1, need(150));
const riceSide = dish(2, 2, need(0.15, 'kg'));

function find(recipes: Dish[], source: IngredientSource, request: Request = { type: 'dish' }, staples: PantryStaple[] = []) {
  return recommend({ recipes, source, request, staples });
}

test.each([
  [150, 'READY'], [150.01, 'READY'], [149.99, 'NEAR_MATCH'], [0, 'NEAR_MATCH'], [null, 'CHECK_QUANTITIES'],
] as const)('150 g requirement with %s g of stock yields %s', (value, status) => {
  const results = find([rice], kitchen(stock(value)));
  expect([...results.eligible, ...results.nearMatches][0].status).toBe(status);
});

test.each([
  [1, 'kg', 1000, 'g'], [300, 'g', 0.3, 'kg'], [0.5, 'L', 500, 'ml'],
  [125, 'ml', 0.125, 'L'], [2, 'count', 2, 'count'], [2, 'count', 2, null],
  [1, 'cup', 250, 'ml'], [125, 'ml', 0.5, 'cup'], [4, 'cup', 1, 'L'],
  [1, 'tbsp', 15, 'ml'], [2.5, 'ml', 0.5, 'tsp'], [1.5, 'tbsp', 4.5, 'tsp'],
  [1, 'tsp', 5, 'ml'], [6, 'tsp', 2, 'tbsp'], [0.5, 'pinch', 0.5, 'pinch'],
] as const)('verifies %s %s against %s %s', (required, unit, quantity, recordedUnit) => {
  const results = find([dish(1, 1, need(required, unit))], kitchen(stock(quantity, recordedUnit)));
  expect(results.eligible[0].checks[0].state).toBe('VERIFIED');
});

test.each(['ml', 'L', 'cup', 'tbsp', 'tsp', 'pinch', 'count', null] as const)('does not compare grams with stock recorded in %s', (unit) => {
  const result = find([rice], kitchen(stock(500, unit))).eligible[0];
  expect(result.status).toBe('CHECK_QUANTITIES');
  expect(result.checks[0].state).toBe('INCOMPATIBLE');
  expect(result.checks[0]).not.toHaveProperty('shortfall');
});

test.each([
  ['cup', 'g'], ['cup', 'kg'], ['pinch', 'ml'], ['pinch', 'count'], ['tsp', 'pinch'], ['pinch', null],
] as const)('a requirement in %s needs checking against %s without a conversion', (unit, stockUnit) => {
  const result = find([dish(1, 1, need(1, unit))], kitchen(stock(1000, stockUnit)));
  expect(result.eligible[0].status).toBe('CHECK_QUANTITIES');
  expect(result.eligible[0].checks[0].state).toBe('INCOMPATIBLE');
  expect(result.eligible[0].checks[0]).not.toHaveProperty('shortfall');
});

test('a complete meal combines decimal metric volumes before checking stock once', () => {
  const recipes = [dish(1, 1, need(0.5, 'cup')), dish(2, 2, need(1.5, 'tbsp')), dish(3, 3, need(0.5, 'tsp'))];
  const request = { type: 'meal', categoryIds: [1, 2, 3] } as const;
  const ready = find(recipes, kitchen(stock(0.6, 'cup')), request);
  expect(ready.eligible[0].checks).toEqual([{ ingredientId: 1, required: '150', unit: 'ml', state: 'VERIFIED' }]);
  const short = find(recipes, kitchen(stock(29.9, 'tsp')), request);
  expect(short.eligible).toHaveLength(0);
  expect(short.nearMatches[0].checks[0]).toMatchObject({ unit: 'ml', required: '150', shortfall: '0.5' });
  expect(find(recipes, quick(1), request).eligible[0].status).toBe('CHECK_QUANTITIES');
});

test('pinches sum separately from other dimensions of the same ingredient', () => {
  const first = dish(1, 1, need(0.1, 'pinch'));
  const second = dish(2, 2, need(0.2, 'pinch'));
  expect(find([first, second], kitchen(stock(0.3, 'pinch')), meal).eligible[0].status).toBe('READY');
  const short = find([first, second], kitchen(stock(0.25, 'pinch')), meal);
  expect(short.nearMatches[0].checks[0]).toMatchObject({ required: '0.3', unit: 'pinch', shortfall: '0.05' });
  const mixed = find([first, dish(2, 2, need(1, 'tsp'))], kitchen(stock(5, 'ml')), meal);
  expect(mixed.eligible[0].status).toBe('CHECK_QUANTITIES');
  expect(mixed.eligible[0].checks.map((check) => check.state)).toEqual(['INCOMPATIBLE', 'VERIFIED']);
});

test('missing and disabled staples stay missing, enabled defaults only supply presence', () => {
  expect(find([rice], kitchen()).nearMatches[0].checks[0].state).toBe('MISSING');
  const disabled = [{ ...staple, enabled: false }];
  expect(find([rice], kitchen(), undefined, disabled).nearMatches[0].checks[0].state).toBe('MISSING');
  expect(find([rice], quick(), undefined, disabled).eligible).toEqual([]);
  for (const source of [kitchen(), quick()]) {
    expect(find([rice], source, undefined, [staple]).eligible[0].checks[0].state).toBe('UNKNOWN');
  }
  expect(find([rice], kitchen(stock(151)), undefined, disabled).eligible[0].status).toBe('READY');
});

test.each(['g', 'ml', null] as const)('explicit zero in %s overrides even an enabled staple', (unit) => {
  const results = find([rice], kitchen(stock(0, unit)), undefined, [staple]);
  expect(results.eligible).toHaveLength(0);
  expect(results.nearMatches[0].checks[0]).toMatchObject({ state: 'INSUFFICIENT', shortfall: '150', unit: 'g' });
  expect(surpriseMe(results, () => 0)).toBeNull();
});

test('a known amount overrides pantry presence and reports the decimal shortfall in compatible units', () => {
  const result = find([rice], kitchen(stock(0.14999, 'kg')), undefined, [staple]);
  expect(result.nearMatches[0].checks[0]).toMatchObject({ shortfall: '0.01', unit: 'g' });
});

test('quick selection and pantry presence combine without quantities or input mutation', () => {
  const selected = [2];
  const source = { type: 'quick', ingredientIds: selected } as const;
  const results = find([dish(1, 1, need(1), need(1, 'ml', 2)), dish(2, 1, need(2, 'count', 3))],
    source, undefined, [staple]);
  expect(results.eligible[0].status).toBe('CHECK_QUANTITIES');
  expect(results.eligible[0].checks.map((item) => item.state)).toEqual(['UNKNOWN', 'UNKNOWN']);
  expect(results.nearMatches[0].checks[0].ingredientId).toBe(3);
  expect(selected).toEqual([2]);
});

test('two individually eligible dishes each need 150 g of rice and together exceed 200 g', () => {
  const dishes = [rice, riceSide];
  const source = kitchen(stock(200));
  expect(find(dishes, source).eligible.map((item) => item.status)).toEqual(['READY', 'READY']);
  const combined = find(dishes, source, meal);
  expect(combined.eligible).toEqual([]);
  expect(combined.nearMatches[0].checks).toEqual([
    { ingredientId: 1, required: '300', unit: 'g', state: 'INSUFFICIENT', shortfall: '100' },
  ]);
  expect(surpriseMe(combined, () => 0)).toBeNull();
  expect(find(dishes, kitchen(stock(0.3, 'kg')), meal).eligible[0].status).toBe('READY');
  expect(source).toEqual(kitchen(stock(200)));
});

test('decimal addition respects exact equality and a tiny real deficit', () => {
  const dishes = [dish(1, 1, need(0.1, 'L')), dish(2, 2, need(0.2, 'L'))];
  expect(find(dishes, kitchen(stock(300, 'ml')), meal).eligible[0].status).toBe('READY');
  const result = find(dishes, kitchen(stock(299.9999999, 'ml')), meal);
  expect(result.nearMatches[0].checks[0]).toMatchObject({ required: '300', shortfall: '0.0000001', unit: 'ml' });
});

test('separate dimensions of one ingredient remain separate and a known shortage wins', () => {
  const dishes = [rice, dish(2, 2, need(50, 'ml'))];
  const result = find(dishes, kitchen(stock(150)), meal).eligible[0];
  expect(result.status).toBe('CHECK_QUANTITIES');
  expect(result.checks.map((item) => item.state)).toEqual(['VERIFIED', 'INCOMPATIBLE']);
  expect(find(dishes, kitchen(stock(100)), meal).eligible).toEqual([]);
});

test('empty collection, empty category selection and missing categories never yield partial meals', () => {
  const empty = find([], kitchen());
  expect(empty.eligible).toEqual([]);
  expect(empty.nearMatches).toEqual([]);
  expect(find([rice], quick(1), { type: 'meal', categoryIds: [] }).eligible).toEqual([]);
  const partial = find([rice], quick(1), meal);
  expect(partial.missingCategoryIds).toEqual([2]);
  expect(partial.eligible).toEqual([]);
  expect(partial.nearMatches).toEqual([]);
});

test('custom categories, repeated selections and duplicate IDs preserve distinct dishes', () => {
  const custom = dish(3, 42, need(1));
  const saved = [rice, rice, riceSide, custom];
  const dishes = find(saved, quick(1), { type: 'dish', categoryId: 42 });
  expect(dishes.eligible.map(recommendationKey)).toEqual(['3']);
  const meals = find(saved, quick(1), { type: 'meal', categoryIds: [42, 1, 42] });
  expect(meals.eligible.map(recommendationKey)).toEqual(['3-1']);
  expect(meals.eligible[0].status).toBe('CHECK_QUANTITIES');
});

test('ready ranks first, near matches rank by blockers and only eligible dishes enter Surprise Me', () => {
  const unknown = dish(2, 1, need(2, 'ml', 2));
  const missing = dish(3, 1, need(1, 'g', 3));
  const both = dish(4, 1, need(1, 'g', 3), need(1, 'g', 4));
  const results = find([both, unknown, missing, rice], kitchen(stock(150), stock(null, null, 2)));
  expect(results.eligible.map(recommendationKey)).toEqual(['1', '2']);
  expect(results.nearMatches.map(recommendationKey)).toEqual(['3', '4']);
  expect(surpriseMe(results, () => 0)?.dishes).toEqual([rice]);
  expect(surpriseMe(results, () => 0.999)?.dishes).toEqual([unknown]);
  expect(surpriseMe(results, () => 0, '1')?.dishes).toEqual([unknown]);
  const draw = jest.fn(() => 0);
  expect(surpriseMe(find([rice], kitchen()), draw)).toBeNull();
  expect(draw).not.toHaveBeenCalled();
});

test('preferences reorder each eligible group, keeping ties stable and never scoring blocked dishes', () => {
  const recipes = [
    dish(1, 1, need(1)), dish(2, 1, need(1)), dish(3, 1, need(1)),
    dish(4, 1, need(1, 'g', 2)), dish(5, 1, need(1, 'g', 2)), dish(6, 1, need(200)),
  ];
  const source = kitchen(stock(100), stock(null, null, 2));
  const score = jest.fn(([id]: readonly number[]) => [0, 0, 0.2, 0.2, 0.7, 0.9, 1][id]);
  const results = recommend({ recipes, source, staples: [], request: { type: 'dish' }, preferences: { dish: score } });
  expect(results.eligible.map(recommendationKey)).toEqual(['2', '3', '1', '5', '4']);
  expect(results.eligible.map((item) => item.status)).toEqual([
    'READY', 'READY', 'READY', 'CHECK_QUANTITIES', 'CHECK_QUANTITIES',
  ]);
  expect(results.personalized).toBe(true);
  expect(results.nearMatches).toEqual(find(recipes, source).nearMatches);
  expect(score).not.toHaveBeenCalledWith([6]);
  expect(surpriseMe(results, () => 0.99)?.dishes[0].id).toBe(4);
});

test('unchanged scores, unavailable models and a single bad prediction preserve the entire default order', () => {
  const recipes = [rice, riceSide, dish(3, 2, need(1))];
  const source = quick(1);
  const original = find(recipes, source);
  expect(original.personalized).toBe(false);
  for (const score of [
    undefined, () => 0.5, ([id]: readonly number[]) => 1 / id,
    ([id]: readonly number[]) => id === 3 ? NaN : id / 3,
    () => { throw new Error('Invalid model'); },
  ]) {
    expect(recommend({ recipes, source, request: { type: 'dish' }, staples: [], preferences: { dish: score } }))
      .toEqual(original);
  }
});

test('only complete meals passing combined checks reach the meal model', () => {
  const recipes = [rice, riceSide, dish(3, 2, need(10)), dish(4, 2, need(50))];
  const score = jest.fn((ids: readonly number[]) => ids.includes(3) ? 0 : 1);
  const single = jest.fn(() => 1);
  const results = recommend({
    recipes, source: kitchen(stock(200)), staples: [], request: meal, preferences: { meal: score, dish: single },
  });
  expect(single).not.toHaveBeenCalled();
  expect(score.mock.calls).toEqual([[[1, 3]], [[1, 4]]]);
  expect(results.eligible.map(recommendationKey)).toEqual(['1-4', '1-3']);
  expect(results.nearMatches.map(recommendationKey)).toEqual(['1-2']);
  expect(surpriseMe(results, () => 0, '1-4')?.dishes[1].id).toBe(3);
});

test('an alternative meal can fit even when the first combination is short', () => {
  const smaller = dish(3, 2, need(50));
  const unknown = dish(4, 2, need(1, 'count', 2));
  const results = find([rice, riceSide, unknown, smaller], kitchen(stock(200), stock(null, null, 2)), meal);
  expect(results.eligible.map(recommendationKey)).toEqual(['1-3', '1-4']);
  expect(results.nearMatches.map(recommendationKey)).toEqual(['1-2']);
  expect(surpriseMe(results, () => 0.5)?.status).toBe('CHECK_QUANTITIES');
  const sole = find([rice, riceSide, smaller], kitchen(stock(200)), meal);
  expect(surpriseMe(sole, () => 0.25, '1-3')?.dishes).toEqual([rice, smaller]);
});

test('uneven category sizes cover every small combination exactly once', () => {
  const saved = [rice, dish(3, 1, need(1)), riceSide, dish(4, 2, need(2)), dish(5, 2, need(3))];
  const results = find(saved, quick(1), meal);
  expect(new Set(results.eligible.map(recommendationKey)).size).toBe(6);
  expect(results.limited).toBe(false);
});

test('large category products produce bounded, diverse complete meals', () => {
  const saved = Array.from({ length: 300 }, (_, index) => dish(index + 1, index % 3, need(1)));
  const request: Request = { type: 'meal', categoryIds: [0, 1, 2] };
  const result = find(saved, kitchen(stock(3)), request);
  expect(result.limited).toBe(true);
  expect(result.eligible).toHaveLength(8);
  expect(new Set(result.eligible.flatMap((item) => item.dishes.map((d) => d.id))).size).toBe(24);
  const blocked = find(saved, kitchen(stock(2)), request);
  expect(blocked.eligible).toHaveLength(0);
  expect(blocked.nearMatches).toHaveLength(3);
  expect(blocked.limited).toBe(true);
});

test('large groups rotate partners when every initial pairing competes for the same ingredient', () => {
  const saved: Dish[] = [];
  const amounts = [stock(1, 'g', 999)];
  for (let index = 1; index <= 40; index++) {
    saved.push(dish(index, 1, need(1, 'g', index)));
    saved.push(dish(index + 40, 2, need(1, 'g', 999)));
    saved.push(dish(index + 80, 3, need(1, 'g', index)));
    amounts.push(stock(1, 'g', index));
  }
  const result = find(saved, kitchen(...amounts), { type: 'meal', categoryIds: [1, 2, 3] });
  expect(result.eligible).toHaveLength(8);
  expect(result.eligible.every(({ status }) => status === 'READY')).toBe(true);
  expect(result.nearMatches[0].checks[0]).toMatchObject({ state: 'INSUFFICIENT', shortfall: '1' });
});

test('all eight combinations of three pairs are distinct and preserve category order', () => {
  const saved = Array.from({ length: 6 }, (_, index) => dish(index + 1, 1 + index % 3, need(1)));
  const result = find(saved, quick(1), { type: 'meal', categoryIds: [1, 2, 3] });
  expect(result.eligible.map(recommendationKey).sort()).toEqual([
    '1-2-3', '1-2-6', '1-5-3', '1-5-6', '4-2-3', '4-2-6', '4-5-3', '4-5-6',
  ]);
});
