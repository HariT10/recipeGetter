import type { CookingEvent, Feedback } from '../personalization';

import { buildPreferenceData, type TrainingDatasets } from './datasets';
import { dishSchema, mealSchema } from './features';
import { type ModelType, type PreferenceModel, predictPreference } from './preferenceModel';
import { trainPreferenceModel } from './training';

export type PreferenceScorers = Partial<Record<ModelType, (recipeIds: readonly number[]) => number>>;

// One in-memory fit per kind for the lifetime of Home. Compare the actual training
// rows, since a deletion or a revised vote can leave counts and latest times intact.
export function createPreferenceRanker() {
  const fits = new Map<ModelType, { rows: string; model: PreferenceModel }>();

  function fit(kind: ModelType, datasets: TrainingDatasets) {
    const dataset = datasets[kind];
    const rows = JSON.stringify(dataset.examples);
    const previous = fits.get(kind);
    if (previous?.rows === rows) return previous.model;
    fits.delete(kind);
    if (!dataset.readiness.ready) return;
    try {
      const result = trainPreferenceModel(kind, datasets);
      if (result.status === 'trained') {
        fits.set(kind, { rows, model: result.model });
        return result.model;
      }
    } catch {
      // An unexpected fit failure must leave the other kind usable.
      return;
    }
  }

  return function prepare(
    history: readonly CookingEvent[], feedback: readonly Feedback[], referenceTime: number,
  ): PreferenceScorers {
    try {
      const { datasets, extract } = buildPreferenceData({ history, feedback, referenceTime });
      const dish = fit('dish', datasets);
      const meal = fit('meal', datasets);
      // The extractor uses an exclusive cutoff. A completed cook read in this
      // same millisecond is already known live. Historical ratings stay strict.
      const cutoff = referenceTime + 1;
      return {
        dish: dish && ((ids) => predictPreference(dish, dishSchema.version, extract.dish(ids[0], cutoff))),
        meal: meal && ((ids) => predictPreference(meal, mealSchema.version, extract.meal(ids, cutoff))),
      };
    } catch {
      fits.clear();
      return {};
    }
  };
}
