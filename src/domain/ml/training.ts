import { targetKey } from '../personalization';

import { assessReadiness, type Readiness, type TrainingDatasets } from './datasets';
import { validateTimestamp } from './features';
import { type LabelledRow, lossAndGradient } from './logisticRegression';
import {
  type ModelType, modelVersion, type PreferenceModel, type Scaling, schemas, standardize,
  type TrainingConfig, validConfig, validFeatures,
} from './preferenceModel';

const defaults = { learningRate: 0.2, maxIterations: 1000, l2: 0.1, tolerance: 1e-6 };

export type FailureReason = Exclude<Readiness['status'], 'ready'> | 'invalid_input' | 'incompatible_schema'
  | 'invalid_config' | 'numerical_failure' | 'dataset_unavailable';

export type TrainingResult =
  | { status: 'trained'; model: PreferenceModel; readiness: Readiness }
  | { status: 'unavailable'; reason: FailureReason; readiness?: Readiness };

export type PreferenceModels = Record<ModelType, TrainingResult>;

export function validRows(type: ModelType, dataset: TrainingDatasets[ModelType], referenceTime: number) {
  validateTimestamp(referenceTime);
  const seen = new Set<string>();
  if (!Array.isArray(dataset.examples)) return false;
  for (const { features, label, ratedAt, recipeIds } of dataset.examples) {
    validateTimestamp(ratedAt);
    if (ratedAt > referenceTime || (label !== 1 && label !== 0) || !validFeatures(type, features)
      || !Array.isArray(recipeIds) || (type === 'meal' && recipeIds.length !== features[5])) return false;
    const key = targetKey({ kind: type, recipeIds });
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

// Compute population deviations on this training partition only. A running mean
// keeps an exactly constant column centered at zero even for fractional values.
function fitScaling(rows: readonly LabelledRow[]): Scaling | null {
  const means = [...rows[0].features];
  for (let i = 1; i < rows.length; i++) {
    for (let j = 0; j < means.length; j++) means[j] += (rows[i].features[j] - means[j]) / (i + 1);
  }
  const deviations = means.map((mean, j) => {
    let variance = 0;
    for (const row of rows) variance += (row.features[j] - mean) ** 2 / rows.length;
    if (!Number.isFinite(variance)) throw new RangeError('Invalid training variance.');
    return Math.sqrt(variance);
  });
  // Avoid amplifying floating-point noise in almost constant columns.
  const floor = 1e-12;
  if (deviations.every((value) => value <= floor)) return null;
  return { means, scales: deviations.map((value) => value <= floor ? 1 : value) };
}

function optimize(rows: readonly LabelledRow[], config: TrainingConfig) {
  let weights = rows[0].features.map(() => 0);
  let bias = 0;
  let iterations = 0;
  let batch = lossAndGradient(rows, weights, bias, config.l2);
  const initialLoss = batch.loss;

  while (true) {
    const converged = Math.abs(batch.biasGradient) <= config.tolerance
      && batch.weightGradient.every((value) => Math.abs(value) <= config.tolerance);
    if (converged || iterations === config.maxIterations) {
      return { weights, bias, initialLoss, finalLoss: batch.loss, iterations, converged };
    }
    const previous = batch.loss;
    weights = weights.map((weight, j) => weight - config.learningRate * batch.weightGradient[j]);
    bias -= config.learningRate * batch.biasGradient;
    iterations++;
    batch = lossAndGradient(rows, weights, bias, config.l2);
    if (batch.loss > previous + 1e-12) throw new RangeError('Training loss increased. Reduce the learning rate.');
  }
}

export function trainPreferenceModel(
  type: ModelType, datasets: TrainingDatasets, options: Partial<TrainingConfig> = {},
): TrainingResult {
  const dataset = datasets?.[type];
  const schema = schemas[type];
  if (!dataset || !schema || dataset.version !== schema.version || !Array.isArray(dataset.featureNames)
    || dataset.featureNames.length !== schema.featureNames.length
    || schema.featureNames.some((name, j) => dataset.featureNames[j] !== name)) {
    return { status: 'unavailable', reason: 'incompatible_schema' };
  }
  const config = { ...defaults, minimumExamples: dataset.readiness?.minimumExamples, ...options };
  if (!validConfig(config)) return { status: 'unavailable', reason: 'invalid_config' };

  try {
    if (!validRows(type, dataset, datasets.referenceTime)) return { status: 'unavailable', reason: 'invalid_input' };
  } catch {
    return { status: 'unavailable', reason: 'invalid_input' };
  }
  // Recheck the rows actually supplied, even if a caller took a subset or changed the minimum.
  const readiness = assessReadiness(dataset.examples, config.minimumExamples);
  if (readiness.status !== 'ready') return { status: 'unavailable', reason: readiness.status, readiness };

  try {
    const scaling = fitScaling(dataset.examples);
    if (!scaling) {
      return {
        status: 'unavailable', reason: 'constant_features',
        readiness: { ...readiness, status: 'constant_features', ready: false, hasVariation: false },
      };
    }
    const rows = dataset.examples.map(({ features, label }) => ({
      features: standardize(features, scaling), label,
    }));
    const { weights, bias, ...diagnostics } = optimize(rows, config);
    const model: PreferenceModel = {
      modelType: type, modelVersion, featureSchemaVersion: schema.version, weights, bias, scaling, config,
      metadata: {
        referenceTime: datasets.referenceTime, exampleCount: readiness.total, positiveCount: readiness.positive,
        ...diagnostics,
      },
    };
    return { status: 'trained', readiness, model };
  } catch (error) {
    if (error instanceof RangeError) return { status: 'unavailable', reason: 'numerical_failure', readiness };
    throw error;
  }
}

export function trainPreferenceModels(
  datasets: TrainingDatasets, options: Partial<TrainingConfig> = {},
): PreferenceModels {
  return {
    dish: trainPreferenceModel('dish', datasets, options),
    meal: trainPreferenceModel('meal', datasets, options),
  };
}
