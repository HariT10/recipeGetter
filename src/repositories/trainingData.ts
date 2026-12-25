import type { Database } from '@/database/connection';
import { buildTrainingData } from '@/domain/trainingData';

import { cookingHistory } from './cookingHistory';
import { favourites, feedback } from './preferences';
import { recipes } from './recipes';

export async function getTrainingData(db: Database, now = Date.now()) {
  const [saved, history, hearts, ratings] = await Promise.all([
    recipes.list(db), cookingHistory.list(db), favourites.list(db), feedback.list(db),
  ]);
  return buildTrainingData({
    savedRecipeIds: saved.map((recipe) => recipe.id),
    history, favourites: hearts, feedback: ratings,
  }, now);
}
