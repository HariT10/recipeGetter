import { expect, test } from '@jest/globals';

import { assessReadiness, buildTrainingDatasets, type Example, type TrainingDatasets } from '@/domain/ml/datasets';
import { evaluatePreferenceModels } from '@/domain/ml/evaluation';
import { dishSchema, type DishVector, mealSchema } from '@/domain/ml/features';

function row(id: number, label: 0 | 1, count: number, ratedAt = id): Example<DishVector> {
  return { recipeIds: [id], ratedAt, label, features: [Math.log1p(count), 0, 1] };
}

function dataset(examples: Example<DishVector>[]): TrainingDatasets {
  return {
    referenceTime: 100,
    dish: { ...dishSchema, examples, readiness: assessReadiness(examples) },
    meal: { ...mealSchema, examples: [], readiness: assessReadiness([]) },
  };
}

const training = Array.from({ length: 10 }, (_, i) => i % 2 ? row(i + 1, 1, 3) : row(i + 1, 0, 1));

test('chronological fit uses only earlier rows for scaling, weights and class prior', () => {
  const later = [row(11, 1, 15, 20), row(12, 0, 1, 20), row(13, 0, 3, 20)];
  const data = dataset([...later, ...training].reverse());
  const before = JSON.stringify(data);
  const { dish, meal } = evaluatePreferenceModels(data, { maxIterations: 1 });
  expect(JSON.stringify(data)).toBe(before);
  expect(dish).toMatchObject({ status: 'evaluated', trainCount: 10, testCount: 3 });
  if (dish.status !== 'evaluated') throw new Error(dish.reason);
  // One update gives weight 0.1, bias zero. Training mean 1.5 ln(2) and scale
  // 0.5 ln(2) produce held-out logits 0.5, -0.1 and 0.1, with no L2 in the loss.
  const loss = (margin: number) => Math.log1p(Math.exp(margin));
  expect(dish.model.logLoss).toBeCloseTo((loss(-0.5) + loss(-0.1) + loss(0.1)) / 3, 12);
  expect(dish.model.accuracy).toBe(2 / 3);
  expect(dish.baseline.logLoss).toBeCloseTo(Math.LN2, 12);
  expect(dish.baseline.accuracy).toBe(1 / 3);
  expect(meal).toMatchObject({ status: 'unavailable', trainCount: 0, testCount: 0 });
  expect(meal).not.toHaveProperty('model');
});

test('the latest timestamp stays intact and a skewed training prior is unchanged by later negatives', () => {
  const rows = [row(1, 0, 1), row(2, 1, 3), row(3, 1, 3), row(4, 1, 3), row(5, 0, 1), row(6, 0, 1, 5)];
  const { dish } = evaluatePreferenceModels(dataset(rows), { minimumExamples: 2 });
  expect(dish).toMatchObject({ status: 'evaluated', trainCount: 4, testCount: 2 });
  if (dish.status !== 'evaluated') throw new Error(dish.reason);
  expect(dish.baseline.logLoss).toBeCloseTo(-Math.log(0.25), 12);
  expect(dish.baseline.accuracy).toBe(0);
});

test('a meal can be evaluated independently with no dish feedback', () => {
  const datasets = buildTrainingDatasets({
    referenceTime: 3, minimumExamples: 2, history: [],
    feedback: [
      { kind: 'meal', recipeIds: [1], updatedAt: 1, rating: 'dislike' },
      { kind: 'meal', recipeIds: [1, 2], updatedAt: 2, rating: 'like' },
      { kind: 'meal', recipeIds: [3], updatedAt: 3, rating: 'dislike' },
    ],
  });
  const { dish, meal } = evaluatePreferenceModels(datasets);
  expect(dish.status).toBe('unavailable');
  expect(meal).toMatchObject({
    status: 'evaluated', trainCount: 2, testCount: 1, model: { accuracy: 1 }, baseline: { accuracy: 0 },
  });
});

test('too few examples, tied times, degenerate training or invalid rows never produce metrics', () => {
  const cases = [
    { rows: training, reason: 'insufficient_evaluation_data' },
    { rows: [...training, row(11, 0, 1)].map((item) => ({ ...item, ratedAt: 1 })), reason: 'insufficient_evaluation_data' },
    { rows: [...training.map((item) => ({ ...item, label: 1 as const })), row(11, 0, 1)], reason: 'only_positive' },
    { rows: [...training.map((item) => ({ ...item, features: training[0].features })), row(11, 1, 3)],
      reason: 'constant_features' },
    { rows: [...training, row(1, 0, 1, 11)], reason: 'invalid_input' },
    { rows: [...training, row(11, 0, NaN)], reason: 'invalid_input' },
  ];
  for (const { rows, reason } of cases) {
    const { dish } = evaluatePreferenceModels(dataset(rows));
    expect(dish).toMatchObject({ status: 'unavailable', reason });
    expect(dish).not.toHaveProperty('model');
    expect(dish).not.toHaveProperty('baseline');
  }
});
