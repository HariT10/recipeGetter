import { assessReadiness, type TrainingDatasets } from './datasets';
import { binaryCrossEntropy, type LabelledRow } from './logisticRegression';
import { type ModelType, preferenceLogit, type TrainingConfig } from './preferenceModel';
import { type FailureReason, trainPreferenceModel, validRows } from './training';

interface Metrics {
  logLoss: number;
  accuracy: number;
}

export type Evaluation = { trainCount: number; testCount: number } & (
  | { status: 'evaluated'; model: Metrics; baseline: Metrics }
  | { status: 'unavailable'; reason: FailureReason | 'insufficient_evaluation_data' }
);

// Choose the timestamp boundary closest to 80% without peeking at labels.
// A tied block stays on one side, even if that leaves no usable holdout.
function splitIndex(rows: readonly { ratedAt: number }[], minimum: number) {
  const target = rows.length * 0.8;
  let split = rows.length;
  for (let i = minimum; i < rows.length; i++) {
    if (rows[i - 1].ratedAt === rows[i].ratedAt) continue;
    if (split === rows.length || Math.abs(i - target) < Math.abs(split - target)) split = i;
  }
  return split;
}

function measure(rows: readonly LabelledRow[], logit: (features: readonly number[]) => number): Metrics {
  let logLoss = 0;
  let correct = 0;
  for (const { features, label } of rows) {
    const value = logit(features);
    logLoss += binaryCrossEntropy(value, label) / rows.length;
    if (Number(value >= 0) === label) correct++;
  }
  if (!Number.isFinite(logLoss)) throw new RangeError('Invalid held-out loss.');
  return { logLoss, accuracy: correct / rows.length };
}

function evaluate(kind: ModelType, datasets: TrainingDatasets, options: Partial<TrainingConfig>): Evaluation {
  const dataset = datasets[kind];
  const minimum = options.minimumExamples ?? dataset.readiness.minimumExamples;
  const empty = { status: 'unavailable', trainCount: 0, testCount: 0 } as const;
  if (!Number.isSafeInteger(minimum) || minimum < 2) return { ...empty, reason: 'invalid_config' };
  try {
    // Validate uniqueness across both partitions, including unordered meal keys.
    if (!validRows(kind, dataset, datasets.referenceTime)) return { ...empty, reason: 'invalid_input' };
  } catch {
    return { ...empty, reason: 'invalid_input' };
  }

  const rows = [...dataset.examples].sort((a, b) => a.ratedAt - b.ratedAt);
  const trainCount = splitIndex(rows, minimum);
  const counts = { trainCount, testCount: rows.length - trainCount };
  if (!counts.testCount) return { ...counts, status: 'unavailable', reason: 'insufficient_evaluation_data' };

  const examples = rows.slice(0, trainCount);
  const test = rows.slice(trainCount);
  const training = {
    ...datasets,
    referenceTime: examples[trainCount - 1].ratedAt,
    [kind]: { ...dataset, examples, readiness: assessReadiness(examples, minimum) },
  };
  const fit = trainPreferenceModel(kind, training, options);
  if (fit.status !== 'trained') return { ...counts, status: 'unavailable', reason: fit.reason };

  const priorLogit = Math.log(fit.readiness.positive / fit.readiness.negative);
  try {
    return {
      ...counts, status: 'evaluated',
      model: measure(test, (features) => preferenceLogit(fit.model, dataset.version, features)),
      baseline: measure(test, () => priorLogit),
    };
  } catch {
    return { ...counts, status: 'unavailable', reason: 'numerical_failure' };
  }
}

// Run explicitly for diagnostics. Never reuse the full-data fits from Home.
export function evaluatePreferenceModels(
  datasets: TrainingDatasets, options: Partial<TrainingConfig> = {},
): Record<ModelType, Evaluation> {
  return { dish: evaluate('dish', datasets, options), meal: evaluate('meal', datasets, options) };
}
