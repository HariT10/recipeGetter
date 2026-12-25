import { expect, test } from '@jest/globals';

import { assessReadiness, type Example, type TrainingDatasets } from '@/domain/ml/datasets';
import { dishSchema, type DishVector, mealSchema, type MealVector } from '@/domain/ml/features';
import {
  deserializeModel, type PreferenceModel, predictPreference, serializeModel, type TrainingConfig,
} from '@/domain/ml/preferenceModel';
import { trainPreferenceModel, trainPreferenceModels, type TrainingResult } from '@/domain/ml/training';

// Synthetic rows for checking the algorithm only. No database access.
const low: Example<DishVector> = { recipeIds: [1], ratedAt: 1, features: [Math.log(2), 0, 1], label: 0 };
const high: Example<DishVector> = { recipeIds: [2], ratedAt: 2, features: [Math.log(4), 0, 1], label: 1 };
const pair = [low, high];
const meals: Example<MealVector>[] = [
  { recipeIds: [1, 2], ratedAt: 1, features: [0, 0, 0, 0, 0, 2], label: 1 },
  { recipeIds: [1, 3], ratedAt: 2, features: [Math.LN2, Math.LN2, Math.LN2, 0, 1, 2], label: 0 },
];

function dataset(dishes = pair, combinations = meals): TrainingDatasets {
  return {
    referenceTime: 4,
    dish: { ...dishSchema, examples: dishes, readiness: assessReadiness(dishes, 2) },
    meal: { ...mealSchema, examples: combinations, readiness: assessReadiness(combinations, 2) },
  };
}

function trained(result: TrainingResult) {
  if (result.status !== 'trained') throw new Error(result.reason);
  return result.model;
}

function dishModel(options: Partial<TrainingConfig> = {}) {
  return trained(trainPreferenceModel('dish', dataset(), options));
}

test('the worked example matches the first full-batch update and its regularized loss', () => {
  const model = dishModel({ maxIterations: 1, learningRate: 0.2, l2: 0.1 });
  const { weights, bias, metadata, scaling } = model;
  expect(scaling.means[0]).toBeCloseTo(1.5 * Math.LN2, 14);
  expect(scaling.scales[0]).toBeCloseTo(0.5 * Math.LN2, 14);
  expect(scaling.scales.slice(1)).toEqual([1, 1]);
  expect(weights[0]).toBeCloseTo(0.1, 14);
  expect(weights.slice(1)).toEqual([0, 0]);
  expect(bias).toBe(0);
  expect(metadata).toMatchObject({ iterations: 1, converged: false, exampleCount: 2, positiveCount: 1 });
  expect(metadata.initialLoss).toBeCloseTo(0.6931471805599453, 14);
  expect(metadata.finalLoss).toBeCloseTo(0.6448966600735709, 14);
  expect(predictPreference(model, 'dish-v1', high.features)).toBeCloseTo(0.52497918747894, 13);
  expect(predictPreference(model, 'dish-v1', low.features)).toBeCloseTo(0.47502081252106, 13);
});

test('repeated fitting is deterministic, lowers loss and stops at the gradient tolerance', () => {
  const original = dataset();
  const before = JSON.stringify(original);
  const first = trainPreferenceModels(original);
  expect(trainPreferenceModels(original)).toEqual(first);
  expect(JSON.stringify(original)).toBe(before);
  for (const result of [first.dish, first.meal]) {
    const { config, metadata } = trained(result);
    expect(metadata.finalLoss).toBeLessThan(metadata.initialLoss);
    expect(metadata.iterations).toBeGreaterThan(1);
    expect(metadata.iterations).toBeLessThan(config.maxIterations);
    expect(metadata.converged).toBe(true);
  }
  const strict = dishModel({ tolerance: 1e-10 });
  expect(strict.metadata.iterations).toBeGreaterThan(trained(first.dish).metadata.iterations);
  expect(dishModel({ l2: 1 }).weights[0]).toBeLessThan(trained(first.dish).weights[0]);
});

test('an unbalanced training batch updates the intercept from the mean residual', () => {
  const third = { ...high, recipeIds: [3] };
  const model = trained(trainPreferenceModel('dish', dataset([...pair, third]), {
    maxIterations: 1, learningRate: 0.3,
  }));
  expect(model.bias).toBeCloseTo(0.05, 14);
});

test('dish and meal training use their own rows, scales, versions and directions', () => {
  const results = trainPreferenceModels(dataset());
  const dish = trained(results.dish);
  const meal = trained(results.meal);
  expect(dish).toMatchObject({ modelType: 'dish', featureSchemaVersion: 'dish-v1', modelVersion: 1 });
  expect(meal).toMatchObject({ modelType: 'meal', featureSchemaVersion: 'meal-v1', modelVersion: 1 });
  expect(dish.weights).toHaveLength(3);
  expect(meal.weights).toHaveLength(6);
  expect(dish.weights[0]).toBeGreaterThan(0);
  expect(meal.weights[0]).toBeLessThan(0);
  expect(trainPreferenceModels(dataset([], meals)).meal).toEqual(results.meal);
  expect(trainPreferenceModels(dataset(pair, [])).dish).toEqual(results.dish);
  expect(predictPreference(meal, 'meal-v1', meals[1].features)).toBeLessThan(0.5);
});

test('a held-out outlier never changes the training scales, including constant columns', () => {
  const model = dishModel();
  const before = serializeModel(model);
  const score = predictPreference(model, 'dish-v1', [40, 10, 1]);
  expect(score).toBeGreaterThan(0.99);
  expect(predictPreference(model, 'dish-v1', [40, 0, 1])).toBe(score);
  expect(predictPreference(model, 'dish-v1', [0, 0, 0])).toBeGreaterThanOrEqual(0);
  expect(score).toBeLessThanOrEqual(1);
  expect(serializeModel(model)).toBe(before);
});

test('readiness is recalculated on the actual partition, even if a stale summary says ready', () => {
  const data = dataset();
  function result(examples: Example<DishVector>[], minimumExamples = 2) {
    return trainPreferenceModel('dish', { ...data, dish: { ...data.dish, examples } }, { minimumExamples });
  }
  expect(result([])).toMatchObject({ status: 'unavailable', reason: 'no_feedback' });
  expect(result([high])).toMatchObject({ reason: 'only_positive' });
  expect(result([low])).toMatchObject({ reason: 'only_negative' });
  expect(result(pair, 3)).toMatchObject({ reason: 'insufficient_examples' });
  expect(result([low, { ...high, features: low.features }])).toMatchObject({ reason: 'constant_features' });
  expect(result([low, { ...high, features: [Math.LN2 + 1e-14, 0, 1] }])).toMatchObject({
    reason: 'constant_features', readiness: { ready: false },
  });
});

test('malformed examples are rejected before fitting without preventing meal training', () => {
  const validMeal = trainPreferenceModels(dataset()).meal;
  for (const fields of [
    { features: [1, 1] }, { features: [NaN, 0, 0] }, { features: [0, Infinity, 0] },
    { features: [0, 1, 2] }, { features: [0, 1, 0] }, { features: [1, 0, 0] },
    { features: [-1, 0, 0] }, { label: 2 }, { recipeIds: [1] },
    { recipeIds: [] }, { ratedAt: 5 }, { ratedAt: NaN },
  ]) {
    const bad = { ...high, ...fields } as Example<DishVector>;
    const result = trainPreferenceModels(dataset([low, bad]));
    expect(result.dish).toEqual({ status: 'unavailable', reason: 'invalid_input' });
    expect(result.meal).toEqual(validMeal);
  }
  const wrongCount = { ...meals[1], recipeIds: [3] };
  expect(trainPreferenceModel('meal', dataset(pair, [meals[0], wrongCount]))).toMatchObject({
    reason: 'invalid_input',
  });
});

test('incompatible schema versions or reordered feature names are rejected before fitting', () => {
  const data = dataset();
  for (const fields of [{ version: 'dish-v2' }, { featureNames: [...dishSchema.featureNames].reverse() }]) {
    const incompatible = { ...data, dish: { ...data.dish, ...fields } } as TrainingDatasets;
    expect(trainPreferenceModel('dish', incompatible)).toEqual({ status: 'unavailable', reason: 'incompatible_schema' });
  }
});

test('invalid training options and numerical divergence return explicit failures', () => {
  for (const options of [
    { maxIterations: 0 }, { maxIterations: 1.5 }, { maxIterations: 10_001 }, { learningRate: 0 },
    { learningRate: Infinity }, { tolerance: NaN }, { tolerance: -1 }, { l2: -1 }, { minimumExamples: 1 },
  ]) {
    expect(trainPreferenceModel('dish', dataset(), options)).toEqual({
      status: 'unavailable', reason: 'invalid_config',
    });
  }
  for (const learningRate of [100, Number.MAX_VALUE]) {
    expect(trainPreferenceModel('dish', dataset(), { learningRate })).toMatchObject({
      status: 'unavailable', reason: 'numerical_failure',
    });
  }
});

test('serialization round trips both models with identical scores and diagnostics', () => {
  const results = trainPreferenceModels(dataset());
  for (const result of [results.dish, results.meal]) {
    const model = trained(result);
    const copy = deserializeModel(serializeModel(model));
    const features = model.modelType === 'dish' ? high.features : meals[0].features;
    expect(copy).toEqual(model);
    expect(predictPreference(copy, model.featureSchemaVersion, features))
      .toBe(predictPreference(model, model.featureSchemaVersion, features));
  }
});

test('incompatible or malformed parameters cannot be serialized, loaded or used for scoring', () => {
  const model = dishModel();
  for (const json of ['{', 'null', '{}', '[]', 'true']) expect(() => deserializeModel(json)).toThrow();
  for (const fields of [
    { modelType: 'other' }, { modelVersion: 2 }, { featureSchemaVersion: 'meal-v1' },
    { weights: [1] }, { weights: [null, 0, 0] }, { bias: NaN },
    { scaling: { ...model.scaling, scales: [0, 1, 1] } },
    { scaling: { ...model.scaling, means: [1, 2] } },
    { scaling: { ...model.scaling, means: [-1, 0, 1] } },
    { config: { ...model.config, learningRate: -1 } },
    { metadata: { ...model.metadata, referenceTime: -1 } },
    { metadata: { ...model.metadata, positiveCount: 0 } },
    { metadata: { ...model.metadata, finalLoss: Infinity } },
    { metadata: { ...model.metadata, iterations: -1 } },
  ]) {
    const bad = { ...model, ...fields } as PreferenceModel;
    expect(() => serializeModel(bad)).toThrow();
    expect(() => deserializeModel(JSON.stringify(bad))).toThrow();
    expect(() => predictPreference(bad, 'dish-v1', low.features)).toThrow();
  }
});

test('prediction validates version and finite input dimensions before scoring', () => {
  const model = dishModel();
  expect(() => predictPreference(model, 'meal-v1', low.features)).toThrow();
  for (const input of [[1], [0, 0, 0, 1], [0, 0, 2], [0, NaN, 1], [Infinity, 0, 0]]) {
    expect(() => predictPreference(model, 'dish-v1', input)).toThrow();
  }
});
