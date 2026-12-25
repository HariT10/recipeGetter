import { expect, test } from '@jest/globals';

import { buildTrainingDatasets } from '@/domain/ml/datasets';
import { createFeatureExtractor, dishSchema, logCount, mealSchema } from '@/domain/ml/features';
import type { CookingEvent, Feedback } from '@/domain/personalization';

const day = 86_400_000;
const cutoff = 10 * day;

function cook(id: number, cookedAt: number, ...recipeIds: number[]): CookingEvent {
  const meal = recipeIds.length > 1;
  return {
    id, cookedAt, kind: meal ? 'meal' : 'dish', source: 'kitchen', categoryFiltered: meal,
    surprise: false, dishes: recipeIds.map((recipeId) => ({
      recipeId, name: `Dish ${recipeId}`, categoryId: recipeId, categoryName: `Group ${recipeId}`,
    })),
  };
}

function rating(id: number, value: Feedback['rating'], updatedAt = cutoff): Feedback {
  return { kind: 'dish', recipeIds: [id], rating: value, updatedAt };
}

const history = [
  cook(1, day, 1), cook(2, 4 * day, 1, 2), cook(3, 6 * day, 1, 2, 3), cook(4, 8 * day, 1),
];
const combination: Feedback = { kind: 'meal', recipeIds: [2, 1], updatedAt: cutoff, rating: 'dislike' };

function checkVector(actual: readonly number[], expected: number[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => {
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeCloseTo(expected[i], 11);
  });
}

test('versioned columns and hand-calculated dish and meal vectors match the documented example', () => {
  expect(dishSchema).toEqual({
    version: 'dish-v1', featureNames: ['logCookCount', 'logDaysSinceCooked', 'everCooked'],
  });
  expect(mealSchema).toEqual({
    version: 'meal-v1', featureNames: [
      'logMeanComponentCount', 'logMeanPairCount', 'logExactMealCount',
      'logDaysSinceExactMeal', 'everCookedExactMeal', 'dishCount',
    ],
  });
  const features = createFeatureExtractor(history);
  // Day 10. A was cooked 4 times, most recently 2 days ago.
  checkVector(features.dish(1, cutoff), [1.6094379124341, 1.09861228866811, 1]);
  // A and B average 3 cooks, occur together twice, exactly once alone on day 4.
  checkVector(features.meal([2, 1], cutoff), [
    1.38629436111989, 1.09861228866811, 0.693147180559945, 1.94591014905531, 1, 2,
  ]);
});

test('all component and pair means include zeros and count pairs within larger meals', () => {
  const extract = createFeatureExtractor(history);
  checkVector(extract.meal([3, 1, 2], cutoff), [
    Math.log1p(7 / 3), Math.log1p(4 / 3), Math.log(2), Math.log(5), 1, 3,
  ]);
  checkVector(extract.meal([1, 2, 99], cutoff), [
    Math.log(3), Math.log1p(2 / 3), 0, 0, 0, 3,
  ]);
  // A and C have only been cooked in A+B+C, never as an exact two-dish meal.
  checkVector(extract.meal([1, 3], cutoff), [Math.log1p(2.5), Math.log(2), 0, 0, 0, 2]);
});

test('unknown recency and a verified same-day cook are distinguishable, including epoch zero', () => {
  const extract = createFeatureExtractor([cook(1, 0, 1)]);
  expect(extract.dish(1, 0)).toEqual([0, 0, 0]);
  expect(extract.dish(1, 1)).toEqual([Math.LN2, 0, 1]);
  expect(extract.dish(1, day)).toEqual([Math.LN2, Math.LN2, 1]);
  expect(extract.dish(10, day)).toEqual([0, 0, 0]);
  expect(extract.meal([10, 11], day)).toEqual([0, 0, 0, 0, 0, 2]);
});

test('a single-dish meal has no pairs and remains distinct from an individual cook and rating', () => {
  const event: CookingEvent = { ...cook(5, day, 1), kind: 'meal', categoryFiltered: true };
  const mealVote: Feedback = { ...combination, recipeIds: [1] };
  const { dish, meal } = buildTrainingDatasets({
    history: [event, cook(7, 2 * day, 1)], feedback: [rating(1, 'like'), mealVote], referenceTime: cutoff,
  });
  expect(dish.examples[0].label).toBe(1);
  expect(meal.examples[0].label).toBe(0);
  checkVector(meal.examples[0].features, [Math.log(3), 0, Math.LN2, Math.log(10), 1, 1]);
});

test('large frequencies stay finite and counts are transformed using natural log of one plus count', () => {
  expect(logCount(0)).toBe(0);
  expect(logCount(Number.MAX_SAFE_INTEGER)).toBeCloseTo(36.7368005696771, 10);
  expect(logCount(Number.MAX_VALUE)).toBeCloseTo(709.782712893384, 10);
  const many = Array.from({ length: 10_000 }, (_, i) => cook(i + 1, i, 1));
  checkVector(createFeatureExtractor(many).dish(1, day), [Math.log(10_001), 0, 1]);
});

test.each([-1, NaN, Infinity, -Infinity])('invalid numeric input %s never reaches a feature vector', (value) => {
  expect(() => logCount(value)).toThrow();
  expect(() => createFeatureExtractor([cook(1, value, 1)])).toThrow();
  expect(() => createFeatureExtractor([]).meal([1], value)).toThrow();
  expect(() => buildTrainingDatasets({ history: [], feedback: [rating(1, 'like', value)], referenceTime: 0 })).toThrow();
});

test('invalid targets cannot create undefined means or duplicate pairs', () => {
  const extract = createFeatureExtractor([]);
  expect(() => extract.meal([], cutoff)).toThrow();
  expect(() => extract.meal([3, 3], cutoff)).toThrow();
  expect(() => extract.dish(0, cutoff)).toThrow();
});

test('each label uses its own strict historical cutoff, including when several cooking events tie', () => {
  const signals = [
    cook(1, day - 1, 1, 2), cook(2, day, 1, 2), cook(3, day, 1), cook(4, day + 1, 2),
  ];
  const votes = [
    rating(2, 'like', day + 2), rating(1, 'dislike', day), { ...combination, updatedAt: day },
  ];
  const result = buildTrainingDatasets({ history: signals, feedback: votes, referenceTime: cutoff });
  expect(result.dish.examples.map((row) => row.ratedAt)).toEqual([day, day + 2]);
  checkVector(result.dish.examples[0].features, [Math.LN2, 0, 1]);
  checkVector(result.dish.examples[1].features, [Math.log(4), 0, 1]);
  checkVector(result.meal.examples[0].features, [Math.LN2, Math.LN2, Math.LN2, 0, 1, 2]);
  const later = buildTrainingDatasets({
    history: [...signals, cook(5, 2 * day, 1, 2)], feedback: votes, referenceTime: cutoff,
  });
  expect(later).toEqual(result);
});

test('the label and other ratings cannot influence features, while future labels are excluded', () => {
  const build = (feedback: Feedback[]) => buildTrainingDatasets({ history, feedback, referenceTime: cutoff });
  const liked = build([rating(1, 'like')]);
  const disliked = build([rating(1, 'dislike'), combination, rating(2, 'like', cutoff + 1)]);
  expect(disliked.dish.examples).toEqual([{ ...liked.dish.examples[0], label: 0 }]);
  expect(liked.meal.examples).toEqual([]);
  expect(disliked.meal.examples[0].features).toEqual(createFeatureExtractor(history).meal([1, 2], cutoff));
  expect(disliked.dish.examples[0].features).toEqual(createFeatureExtractor(history).dish(1, cutoff));
});

test('reordered inputs and recipe names cannot affect vectors, example order or target identity', () => {
  const feedback = Object.freeze([combination, rating(2, 'dislike'), rating(1, 'like')]);
  const first = buildTrainingDatasets({ history, feedback, referenceTime: cutoff });
  const second = buildTrainingDatasets({
    history: Object.freeze([...history].reverse().map((event) => ({
      ...event, dishes: [...event.dishes].reverse().map((item) => ({ ...item, name: 'Renamed' })),
    }))),
    feedback: [rating(1, 'like'), rating(2, 'dislike'), { ...combination, recipeIds: [1, 2] }],
    referenceTime: cutoff,
  });
  expect(first).toEqual(second);
  expect(first.meal.examples[0].recipeIds).toEqual([1, 2]);
  expect(combination.recipeIds).toEqual([2, 1]);
  expect(first.dish.examples.map((row) => row.recipeIds)).toEqual([[1], [2]]);
});

test('cooking alone never produces labels and empty datasets report no feedback', () => {
  const result = buildTrainingDatasets({ history, feedback: [], referenceTime: cutoff });
  for (const set of [result.dish, result.meal]) {
    expect(set.examples).toEqual([]);
    expect(set.readiness).toMatchObject({ status: 'no_feedback', ready: false, positive: 0, negative: 0 });
  }
});

test('single-class, sparse and constant feature datasets report separate readiness reasons', () => {
  const likes = [rating(1, 'like'), rating(2, 'like')];
  const dislikes = [rating(3, 'dislike'), rating(4, 'dislike')];
  function readiness(votes: Feedback[], events = history) {
    return buildTrainingDatasets({ history: events, feedback: votes, referenceTime: cutoff, minimumExamples: 4 })
      .dish.readiness;
  }
  expect(readiness(likes)).toMatchObject({ status: 'only_positive', ready: false });
  expect(readiness(dislikes)).toMatchObject({ status: 'only_negative', ready: false });
  expect(readiness([...likes, dislikes[0]]).status).toBe('insufficient_examples');
  expect(readiness([...likes, ...dislikes], []).status).toBe('constant_features');
  expect(readiness([...likes, ...dislikes])).toEqual({
    status: 'ready', ready: true, total: 4, positive: 2, negative: 2, minimumExamples: 4, hasVariation: true,
  });
});

test('meal readiness counts only meal ratings and does not depend on dish readiness', () => {
  const other: Feedback = { ...combination, recipeIds: [3, 4], rating: 'like' };
  const result = buildTrainingDatasets({
    history, feedback: [rating(1, 'like'), combination, other], referenceTime: cutoff, minimumExamples: 2,
  });
  expect(result.dish.readiness.status).toBe('only_positive');
  expect(result.meal.readiness).toMatchObject({ ready: true, total: 2, positive: 1, negative: 1 });
});

test('the default minimum includes the tenth example only when its rating time is reached', () => {
  const feedback = Array.from({ length: 10 }, (_, index) =>
    rating(index + 1, index % 2 === 0 ? 'like' : 'dislike', cutoff + index));
  const before = buildTrainingDatasets({ history, feedback, referenceTime: cutoff + 8 });
  const at = buildTrainingDatasets({ history, feedback, referenceTime: cutoff + 9 });
  expect(before.dish.readiness).toMatchObject({
    status: 'insufficient_examples', minimumExamples: 10, total: 9, ready: false,
  });
  expect(at.dish.readiness).toMatchObject({ status: 'ready', total: 10, positive: 5, negative: 5, ready: true });
  expect(at.meal.readiness.status).toBe('no_feedback');
});

test('duplicate targets, unknown labels and invalid readiness settings are rejected', () => {
  const args = { history, feedback: [combination], referenceTime: cutoff };
  expect(() => buildTrainingDatasets({ ...args, minimumExamples: 1 })).toThrow();
  expect(() => buildTrainingDatasets({ ...args, feedback: [combination, { ...combination, recipeIds: [1, 2] }] })).toThrow();
  expect(() => buildTrainingDatasets({ ...args, feedback: [{ ...combination, rating: 'skip' } as unknown as Feedback] })).toThrow();
});
