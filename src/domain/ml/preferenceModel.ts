import { dishSchema, mealSchema, validateTimestamp } from './features';
import { dotProduct, sigmoid } from './logisticRegression';

export const schemas = { dish: dishSchema, meal: mealSchema } as const;
export type ModelType = keyof typeof schemas;
export const modelVersion = 1;

export interface TrainingConfig {
  readonly learningRate: number;
  readonly maxIterations: number;
  readonly l2: number;
  readonly tolerance: number;
  readonly minimumExamples: number;
}

export interface Scaling {
  readonly means: readonly number[];
  readonly scales: readonly number[];
}

export interface PreferenceModel {
  readonly modelType: ModelType;
  readonly modelVersion: typeof modelVersion;
  readonly featureSchemaVersion: (typeof schemas)[ModelType]['version'];
  readonly weights: readonly number[];
  readonly bias: number;
  readonly scaling: Scaling;
  readonly config: TrainingConfig;
  readonly metadata: {
    readonly referenceTime: number;
    readonly exampleCount: number;
    readonly positiveCount: number;
    readonly initialLoss: number;
    readonly finalLoss: number;
    readonly iterations: number;
    readonly converged: boolean;
  };
}

export function validConfig(config: TrainingConfig) {
  return !!config && Number.isFinite(config.learningRate) && config.learningRate > 0
    && Number.isSafeInteger(config.maxIterations) && config.maxIterations > 0 && config.maxIterations <= 10_000
    && Number.isFinite(config.l2) && config.l2 >= 0
    && Number.isFinite(config.tolerance) && config.tolerance > 0
    && Number.isSafeInteger(config.minimumExamples) && config.minimumExamples >= 2;
}

function finiteVector(values: readonly number[], size: number) {
  if (!Array.isArray(values) || values.length !== size) return false;
  for (const value of values) if (!Number.isFinite(value)) return false;
  return true;
}

export function validFeatures(type: ModelType, features: readonly number[]) {
  if (!finiteVector(features, schemas[type].featureNames.length) || features.some((x) => x < 0)) return false;
  // Both schemas contain the same log count, log recency and ever-cooked triple.
  const start = type === 'dish' ? 0 : 2;
  const count = features[start];
  const days = features[start + 1];
  const flag = features[start + 2];
  if (flag !== Number(count > 0) || (!flag && days !== 0)) return false;
  return type === 'dish' || (Number.isSafeInteger(features[5]) && features[5] > 0
    && (features[5] !== 1 || features[1] === 0));
}

export function standardize(features: readonly number[], { means, scales }: Scaling) {
  return features.map((value, index) => {
    const scaled = (value - means[index]) / scales[index];
    if (!Number.isFinite(scaled)) throw new RangeError('Invalid standardized value.');
    return scaled;
  });
}

// JSON and callers outside TypeScript can supply a different schema or invalid numbers.
function validateModel(model: PreferenceModel) {
  if (!model || (model.modelType !== 'dish' && model.modelType !== 'meal')
    || model.modelVersion !== modelVersion || model.featureSchemaVersion !== schemas[model.modelType].version) {
    throw new Error('Incompatible preference model or feature schema.');
  }
  const { weights, bias, scaling, config, metadata } = model;
  const size = schemas[model.modelType].featureNames.length;
  if (!finiteVector(weights, size) || !Number.isFinite(bias) || !scaling
    || !finiteVector(scaling.means, size) || !finiteVector(scaling.scales, size)
    || scaling.means.some((mean) => mean < 0) || scaling.scales.some((scale) => scale <= 0)
    || !validConfig(config)) {
    throw new Error('Invalid preference model parameters.');
  }
  if (!metadata || !Number.isSafeInteger(metadata.exampleCount) || metadata.exampleCount < config.minimumExamples
    || !Number.isSafeInteger(metadata.positiveCount) || metadata.positiveCount < 1
    || metadata.positiveCount >= metadata.exampleCount || !Number.isFinite(metadata.initialLoss)
    || metadata.initialLoss < 0 || !Number.isFinite(metadata.finalLoss) || metadata.finalLoss < 0
    || !Number.isSafeInteger(metadata.iterations) || metadata.iterations < 0
    || metadata.iterations > config.maxIterations || typeof metadata.converged !== 'boolean'
    || (!metadata.converged && metadata.iterations !== config.maxIterations)) {
    throw new Error('Invalid training metadata.');
  }
  validateTimestamp(metadata.referenceTime);
}

export function serializeModel(model: PreferenceModel): string {
  validateModel(model);
  return JSON.stringify(model);
}

export function deserializeModel(json: string): PreferenceModel {
  const model: PreferenceModel = JSON.parse(json);
  validateModel(model);
  return model;
}

export function preferenceLogit(
  model: PreferenceModel, schemaVersion: PreferenceModel['featureSchemaVersion'], features: readonly number[],
): number {
  validateModel(model);
  if (schemaVersion !== model.featureSchemaVersion || !validFeatures(model.modelType, features)) {
    throw new Error('Incompatible prediction features.');
  }
  const input = standardize(features, model.scaling);
  return dotProduct(model.weights, input) + model.bias;
}

export function predictPreference(
  model: PreferenceModel, schemaVersion: PreferenceModel['featureSchemaVersion'], features: readonly number[],
): number {
  return sigmoid(preferenceLogit(model, schemaVersion, features));
}
