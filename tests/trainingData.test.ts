import { expect, test } from '@jest/globals';

import { type CookingEvent, targetKey } from '@/domain/personalization';
import { buildTrainingData } from '@/domain/trainingData';

const day = 86_400_000;
const event: CookingEvent = {
  id: 1, kind: 'dish', source: 'recipe', surprise: false, categoryFiltered: false, cookedAt: day,
  dishes: [{ recipeId: 4, name: 'Rice', categoryId: 1, categoryName: 'Base' }],
};

test.each([
  [day - 1, 0], [day, 0], [2 * day - 1, 0], [2 * day, 1], [3 * day, 2],
])('elapsed days are complete 24-hour periods at %s ms', (now, elapsed) => {
  const data = buildTrainingData({
    savedRecipeIds: [4], history: [event], feedback: [], favourites: [],
  }, now);
  expect(data.recipes[0].daysSinceLastCooked).toBe(elapsed);
});

test('direct dishes at the same time are separate events and never count as a pair', () => {
  const other = { ...event, id: 2, dishes: [{ ...event.dishes[0], recipeId: 7 }] };
  const data = buildTrainingData({
    savedRecipeIds: [4, 7], history: [event, other], feedback: [], favourites: [],
  }, day);
  expect(data.pairs).toEqual([]);
  expect(data.meals).toEqual([]);
  expect(data.recipes.map((item) => item.timesCooked)).toEqual([1, 1]);
});

test('target identity is order independent, unambiguous and keeps the input order intact', () => {
  const ids = Object.freeze([23, 1]);
  const key = targetKey({ kind: 'meal', recipeIds: ids });
  expect(key).toBe(targetKey({ kind: 'meal', recipeIds: [1, 23] }));
  expect(key).not.toBe(targetKey({ kind: 'meal', recipeIds: [12, 3] }));
  expect(targetKey({ kind: 'meal', recipeIds: [1] })).not.toBe(targetKey({ kind: 'dish', recipeIds: [1] }));
  expect(ids).toEqual([23, 1]);
});

test.each([[], [2, 2], [1.25], [0], [-1], [Number.NaN]].map((recipeIds) => ({ recipeIds })))(
  'invalid target at index %# is rejected',
  ({ recipeIds }) => expect(() => targetKey({ kind: 'meal', recipeIds })).toThrow(),
);
