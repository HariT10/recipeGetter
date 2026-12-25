import type { Database } from '@/database/connection';
import { buildTrainingDatasets } from '@/domain/ml/datasets';
import { createFeatureExtractor } from '@/domain/ml/features';
import type { TrainingConfig } from '@/domain/ml/preferenceModel';
import { type PreferenceModels, trainPreferenceModels } from '@/domain/ml/training';

import { cookingHistory } from './cookingHistory';
import { feedback } from './preferences';

// Re-read retained rows on each build so edits, removals and undo are respected.
export async function getTrainingDatasets(db: Database, referenceTime: number, minimumExamples?: number) {
  const [history, ratings] = await Promise.all([cookingHistory.list(db), feedback.list(db)]);
  return buildTrainingDatasets({ history, feedback: ratings, referenceTime, minimumExamples });
}

export async function getPredictionFeatures(db: Database) {
  return createFeatureExtractor(await cookingHistory.list(db));
}

// Always start from retained rows and zero weights. No model is read or written.
export async function retrainPreferenceModels(
  db: Database, referenceTime: number, options: Partial<TrainingConfig> = {},
): Promise<PreferenceModels> {
  let datasets;
  try {
    datasets = await getTrainingDatasets(db, referenceTime);
  } catch (error) {
    const reason = error instanceof RangeError ? 'invalid_input' : 'dataset_unavailable';
    return {
      dish: { status: 'unavailable', reason },
      meal: { status: 'unavailable', reason },
    };
  }
  return trainPreferenceModels(datasets, options);
}
