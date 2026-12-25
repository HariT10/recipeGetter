import { type CookingEvent, type Feedback, targetKey } from '../personalization';

import {
  createFeatureExtractor, dishSchema, type DishVector, mealSchema, type MealVector, validateTimestamp,
} from './features';

export type Label = 0 | 1;

export interface Example<Vector extends DishVector | MealVector> {
  readonly recipeIds: readonly number[];
  readonly ratedAt: number;
  readonly features: Vector;
  readonly label: Label;
}

export interface Readiness {
  readonly status: 'no_feedback' | 'only_positive' | 'only_negative' | 'insufficient_examples'
    | 'constant_features' | 'ready';
  readonly ready: boolean;
  readonly total: number;
  readonly positive: number;
  readonly negative: number;
  readonly minimumExamples: number;
  readonly hasVariation: boolean;
}

export interface TrainingDatasets {
  readonly referenceTime: number;
  readonly dish: typeof dishSchema & {
    readonly examples: readonly Example<DishVector>[];
    readonly readiness: Readiness;
  };
  readonly meal: typeof mealSchema & {
    readonly examples: readonly Example<MealVector>[];
    readonly readiness: Readiness;
  };
}

// A provisional sample-size check, not an estimate of prediction quality.
export function assessReadiness(
  examples: readonly Example<DishVector | MealVector>[], minimumExamples = 10,
): Readiness {
  if (!Number.isSafeInteger(minimumExamples) || minimumExamples < 2) {
    throw new RangeError('The minimum must allow at least one example of each class.');
  }
  const total = examples.length;
  const positive = examples.reduce((count, row) => count + row.label, 0);
  const negative = total - positive;
  const hasVariation = examples.some((row) =>
    row.features.some((value, index) => value !== examples[0].features[index]));
  let status: Readiness['status'] = 'ready';
  if (!total) status = 'no_feedback';
  else if (!negative) status = 'only_positive';
  else if (!positive) status = 'only_negative';
  else if (total < minimumExamples) status = 'insufficient_examples';
  else if (!hasVariation) status = 'constant_features';
  return { status, ready: status === 'ready', total, positive, negative, minimumExamples, hasVariation };
}

interface DatasetInput {
  readonly history: readonly CookingEvent[];
  readonly feedback: readonly Feedback[];
  readonly referenceTime: number;
  readonly minimumExamples?: number;
}

// Input is the current set of explicit ratings, not a change log. A later
// revision replaces the entire example, including its feature cutoff.
export function buildTrainingDatasets(input: DatasetInput): TrainingDatasets {
  return buildPreferenceData(input).datasets;
}

// Training and live predictions can share one index of the same retained events.
export function buildPreferenceData({
  history, feedback, referenceTime, minimumExamples,
}: DatasetInput) {
  validateTimestamp(referenceTime);
  const extract = createFeatureExtractor(history);
  const dishes: Example<DishVector>[] = [];
  const meals: Example<MealVector>[] = [];
  const seen = new Set<string>();

  const ratings = feedback.map((item) => {
    validateTimestamp(item.updatedAt);
    return { item, key: targetKey(item) };
  }).sort((a, b) => a.item.updatedAt - b.item.updatedAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  for (const { item, key } of ratings) {
    if (item.updatedAt > referenceTime) break;
    if (seen.has(key)) throw new Error('Expected one current rating per target.');
    seen.add(key);
    if (item.rating !== 'like' && item.rating !== 'dislike') throw new Error('Expected an explicit rating.');
    const label: Label = item.rating === 'like' ? 1 : 0;
    const ratedAt = item.updatedAt;
    const recipeIds = [...item.recipeIds].sort((a, b) => a - b);
    if (item.kind === 'dish') {
      dishes.push({ recipeIds, ratedAt, label, features: extract.dish(recipeIds[0], ratedAt) });
    } else {
      meals.push({ recipeIds, ratedAt, label, features: extract.meal(recipeIds, ratedAt) });
    }
  }

  const datasets: TrainingDatasets = {
    referenceTime,
    dish: { ...dishSchema, examples: dishes, readiness: assessReadiness(dishes, minimumExamples) },
    meal: { ...mealSchema, examples: meals, readiness: assessReadiness(meals, minimumExamples) },
  };
  return { datasets, extract };
}
