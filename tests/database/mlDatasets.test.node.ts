import { afterEach, beforeEach, expect, test } from '@jest/globals';

import { initializeDatabase } from '@/database/migrations';
import { dishSchema } from '@/domain/ml/features';
import { predictPreference } from '@/domain/ml/preferenceModel';
import type { CookingInput } from '@/domain/personalization';
import { cookingHistory } from '@/repositories/cookingHistory';
import { getPredictionFeatures, getTrainingDatasets, retrainPreferenceModels } from '@/repositories/mlDatasets';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';
import { getTrainingData } from '@/repositories/trainingData';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
let a: number;
let b: number;
const day = 86_400_000;

function save(name: string, categoryId: number) {
  return recipes.create(db, {
    name, categoryId, ingredients: [{ name: 'rice', quantity: 100, unit: 'g' }],
  });
}

function dish(id: number): CookingInput {
  return { kind: 'dish', source: 'recipe', recipeIds: [id], categoryFiltered: false, surprise: false };
}

function meal(...ids: number[]): CookingInput {
  return { kind: 'meal', source: 'quick', recipeIds: ids, categoryFiltered: true, surprise: false };
}

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
  a = await save('A', 1);
  b = await save('B', 2);
});

afterEach(() => db.sqlite.close());

test('the repository builds deterministic rows without writes and shares the prediction cutoff', async () => {
  await cookingHistory.record(db, dish(a), day);
  await cookingHistory.record(db, meal(a, b), 2 * day);
  await feedback.set(db, dish(b), 'dislike', 2 * day);
  await feedback.set(db, meal(b, a), 'like', 3 * day);
  await cookingHistory.record(db, meal(a, b), 4 * day);
  const changes = () => db.getFirstAsync<{ count: number }>('SELECT total_changes() AS count');
  const before = await changes();
  const result = await getTrainingDatasets(db, 5 * day);
  const predict = await getPredictionFeatures(db);
  expect(result.dish.examples).toEqual([{
    recipeIds: [b], ratedAt: 2 * day, label: 0, features: [0, 0, 0],
  }]);
  expect(result.dish.examples[0].features).toEqual(predict.dish(b, 2 * day));
  expect(result.meal.examples).toEqual([{
    recipeIds: [a, b], ratedAt: 3 * day, label: 1, features: predict.meal([b, a], 3 * day),
  }]);
  expect(result.meal.examples[0].features[2]).toBe(Math.LN2);
  expect(predict.meal([a, b], 5 * day)[2]).toBeCloseTo(Math.log(3));
  expect(await getTrainingDatasets(db, 5 * day)).toEqual(result);
  expect(await changes()).toEqual(before);
});

test('replacing feedback uses its new time and removing it leaves no historical label', async () => {
  await feedback.set(db, dish(a), 'like', day);
  await cookingHistory.record(db, dish(a), 2 * day);
  await feedback.set(db, dish(a), 'like', 3 * day);
  const original = await getTrainingDatasets(db, 4 * day);
  expect(original.dish.examples).toEqual([{ recipeIds: [a], ratedAt: day, label: 1, features: [0, 0, 0] }]);
  await feedback.set(db, dish(a), 'dislike', 3 * day);
  const edited = await getTrainingDatasets(db, 4 * day);
  expect(edited.dish.examples).toEqual([{
    recipeIds: [a], ratedAt: 3 * day, label: 0, features: [Math.LN2, Math.LN2, 1],
  }]);
  // Version 3 has no record of the prior rating after an edit.
  expect((await getTrainingDatasets(db, 2 * day)).dish.examples).toEqual([]);
  await feedback.set(db, dish(a), null);
  expect((await getTrainingDatasets(db, 4 * day)).dish.readiness.status).toBe('no_feedback');
  expect(await cookingHistory.list(db)).toHaveLength(1);
});

test('deleting an event removes every component, pair and exact contribution at the next build', async () => {
  const id = await cookingHistory.record(db, meal(b, a), day);
  await feedback.set(db, dish(a), 'like', 2 * day);
  await feedback.set(db, meal(a, b), 'dislike', 2 * day);
  const original = await getTrainingDatasets(db, 3 * day);
  expect(original.meal.examples[0].features).toEqual([Math.LN2, Math.LN2, Math.LN2, Math.LN2, 1, 2]);
  await cookingHistory.remove(db, id);
  const after = await getTrainingDatasets(db, 3 * day);
  expect(after.meal.examples[0]).toMatchObject({ label: 0, features: [0, 0, 0, 0, 0, 2] });
  expect(after.dish.examples[0]).toMatchObject({ label: 1, features: [0, 0, 0] });
  const fresh = await getPredictionFeatures(db);
  expect(fresh.meal([a, b], 3 * day)).toEqual(after.meal.examples[0].features);
});

test('meal edits are order independent and meal removal preserves the dish label', async () => {
  await feedback.set(db, dish(a), 'like', 0);
  await feedback.set(db, meal(b, a), 'dislike', day);
  await cookingHistory.record(db, meal(a, b), 2 * day);
  await feedback.set(db, meal(a, b), 'like', 3 * day);
  const revised = await getTrainingDatasets(db, 3 * day);
  expect(revised.meal.examples).toHaveLength(1);
  expect(revised.meal.examples[0]).toMatchObject({ label: 1, ratedAt: 3 * day });
  expect(revised.meal.examples[0].features[4]).toBe(1);
  await feedback.set(db, meal(b, a), null);
  const cleared = await getTrainingDatasets(db, 3 * day);
  expect(cleared.meal.examples).toEqual([]);
  expect(cleared.dish).toEqual(revised.dish);
});

test('favourite changes, current names and the Sprint 6A aggregate cannot leak into examples', async () => {
  await favourites.set(db, a, true, day);
  await feedback.set(db, dish(a), 'dislike', 2 * day);
  await feedback.set(db, meal(a, b), 'like', 2 * day);
  const original = await getTrainingDatasets(db, 6 * day);
  const predictions = await getPredictionFeatures(db);
  await favourites.set(db, a, false, 3 * day);
  await favourites.set(db, b, true, 4 * day);
  await recipes.update(db, a, {
    name: 'New name', categoryId: 3, ingredients: [{ name: 'pear', quantity: 2, unit: 'count' }],
  });
  const current = await getPredictionFeatures(db);
  expect(current.dish(a, 6 * day)).toEqual(predictions.dish(a, 6 * day));
  expect(current.meal([a, b], 6 * day)).toEqual(predictions.meal([a, b], 6 * day));
  await cookingHistory.record(db, meal(a, b), 5 * day);
  expect((await getTrainingData(db, 6 * day)).recipes[0]).toMatchObject({ timesCooked: 1, rating: 'dislike' });
  expect(await getTrainingDatasets(db, 6 * day)).toEqual(original);
});

test('deleted recipes lose their labels and a replacement starts with no history', async () => {
  await cookingHistory.record(db, meal(a, b), day);
  await feedback.set(db, dish(b), 'like', 2 * day);
  await feedback.set(db, meal(a, b), 'like', 2 * day);
  await recipes.remove(db, b);
  const replacement = await save('B', 2);
  const sets = await getTrainingDatasets(db, 3 * day);
  expect(sets.meal.examples).toEqual([]);
  expect(sets.dish.examples).toEqual([]);
  const prediction = await getPredictionFeatures(db);
  expect(prediction.dish(replacement, 3 * day)).toEqual([0, 0, 0]);
  expect(prediction.dish(a, 3 * day)[0]).toBe(Math.LN2);
});

test('retraining reads retained ratings, removes their influence and never stores a model', async () => {
  const c = await save('C', 1);
  const fit = () => retrainPreferenceModels(db, 5 * day, { minimumExamples: 2 });
  const changes = () => db.getFirstAsync<{ count: number }>('SELECT total_changes() AS count');
  const empty = await fit();
  expect(empty.dish).toMatchObject({ reason: 'no_feedback' });
  expect(empty.meal).toMatchObject({ reason: 'no_feedback' });
  await cookingHistory.record(db, meal(a, b), day);
  await cookingHistory.record(db, dish(a), 2 * day);
  await feedback.set(db, dish(a), 'like', 3 * day);
  await feedback.set(db, dish(b), 'dislike', 3 * day);
  await feedback.set(db, meal(a, b), 'like', 3 * day);
  await feedback.set(db, meal(c, b), 'dislike', 3 * day);
  const before = await changes();
  const defaults = await retrainPreferenceModels(db, 5 * day);
  expect(defaults.dish).toMatchObject({ reason: 'insufficient_examples', readiness: { minimumExamples: 10 } });
  const baseline = await fit();
  expect(baseline.dish).toMatchObject({ status: 'trained', model: { metadata: { exampleCount: 2 } } });
  expect(baseline.meal).toMatchObject({ status: 'trained', model: { metadata: { exampleCount: 2 } } });
  expect(await fit()).toEqual(baseline);
  expect(await changes()).toEqual(before);

  await feedback.set(db, dish(c), 'like', 4 * day);
  const withExtraVote = await fit();
  expect(withExtraVote.dish).toMatchObject({ status: 'trained', model: { metadata: { exampleCount: 3 } } });
  expect(withExtraVote.meal).toEqual(baseline.meal);
  await feedback.set(db, dish(c), null);
  expect(await fit()).toEqual(baseline);
  await feedback.set(db, dish(b), null);
  const sparse = await fit();
  expect(sparse.dish).toMatchObject({ status: 'unavailable', reason: 'only_positive' });
  expect(sparse.dish).not.toHaveProperty('model');
  expect(sparse.meal).toEqual(baseline.meal);
  await feedback.set(db, meal(b, a), null);
  expect((await fit()).meal).toMatchObject({ status: 'unavailable', reason: 'only_negative' });
});

test('removing history restores the original scales, parameters and diagnostics for both models', async () => {
  const c = await save('C', 1);
  const fit = () => retrainPreferenceModels(db, 6 * day, { minimumExamples: 2 });
  await cookingHistory.record(db, meal(a, b), day);
  await feedback.set(db, dish(a), 'like', 4 * day);
  await feedback.set(db, dish(c), 'dislike', 4 * day);
  await feedback.set(db, meal(a, b), 'like', 4 * day);
  await feedback.set(db, meal(c, b), 'dislike', 4 * day);
  const baseline = await fit();
  const extra = await cookingHistory.record(db, meal(c, b), 2 * day);
  const revised = await fit();
  for (const kind of ['dish', 'meal'] as const) {
    expect(baseline[kind].status).toBe('trained');
    expect(revised[kind].status).toBe('trained');
    expect(revised[kind]).not.toEqual(baseline[kind]);
  }
  await cookingHistory.remove(db, extra);
  expect(await fit()).toEqual(baseline);
  await cookingHistory.record(db, meal(c, b), 5 * day);
  expect(await fit()).toEqual(baseline);
});

test('a failed read returns unavailable models without affecting the next retraining request', async () => {
  const broken = new NodeDatabase();
  try {
    const failed = await retrainPreferenceModels(broken, day);
    expect(failed.dish).toEqual({ status: 'unavailable', reason: 'dataset_unavailable' });
    expect(failed.meal).toEqual(failed.dish);
    await initializeDatabase(broken);
    expect((await retrainPreferenceModels(broken, day)).dish).toMatchObject({ reason: 'no_feedback' });
  } finally {
    broken.sqlite.close();
  }
});

test('default training learns from ten retained ratings and reflects an edited label', async () => {
  const ids = [a, b];
  for (let i = 2; i < 10; i++) ids.push(await save(`Dish ${i}`, 1));
  for (const [i, id] of ids.entries()) {
    if (i < 5) await cookingHistory.record(db, dish(id), day);
    await feedback.set(db, dish(id), i < 5 ? 'like' : 'dislike', 2 * day);
  }
  const fit = () => retrainPreferenceModels(db, 4 * day);
  const { dish: first, meal: cold } = await fit();
  if (first.status !== 'trained') throw new Error(first.reason);
  expect(first.model.metadata).toMatchObject({ exampleCount: 10, positiveCount: 5, converged: true });
  expect(cold).toMatchObject({ status: 'unavailable', reason: 'no_feedback' });
  const features = await getPredictionFeatures(db);
  const cooked = features.dish(a, 4 * day);
  const score = predictPreference(first.model, dishSchema.version, cooked);
  expect(score).toBeGreaterThan(predictPreference(first.model, dishSchema.version, features.dish(ids[9], 4 * day)));
  await feedback.set(db, dish(a), 'dislike', 3 * day);
  const { dish: edited } = await fit();
  if (edited.status !== 'trained') throw new Error(edited.reason);
  expect(edited.model.metadata).toMatchObject({ exampleCount: 10, positiveCount: 4 });
  expect(predictPreference(edited.model, dishSchema.version, cooked)).toBeLessThan(score);
  await feedback.set(db, dish(a), null);
  expect((await fit()).dish).toMatchObject({ reason: 'insufficient_examples' });
  expect((await retrainPreferenceModels(db, NaN)).dish).toMatchObject({ reason: 'invalid_input' });
});
