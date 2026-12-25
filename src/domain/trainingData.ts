import {
  type CookingEvent, daysSinceCooked, type Favourite, type Feedback, type Rating, recipePairs, targetKey,
} from './personalization';

interface Signals {
  savedRecipeIds: number[];
  history: CookingEvent[];
  favourites: Favourite[];
  feedback: Feedback[];
}

interface Frequency {
  timesCooked: number;
  lastCookedAt: number | null;
}

interface RecipeFeatures extends Frequency {
  recipeId: number;
  isSaved: boolean;
  favourite: boolean;
  rating: Rating | null;
}

function count(frequency: Frequency, at: number) {
  frequency.timesCooked++;
  frequency.lastCookedAt = Math.max(frequency.lastCookedAt ?? 0, at);
}

// Recompute from current rows. No cached counters survive an undo or deletion.
export function buildTrainingData(signals: Signals, now: number) {
  const saved = new Set(signals.savedRecipeIds);
  const hearts = new Set(signals.favourites.map(({ recipeId }) => recipeId));
  const dishes = new Map<number, RecipeFeatures>();
  const pairs = new Map<string, { firstId: number; secondId: number; timesTogether: number }>();
  const meals = new Map<string, Frequency & { recipeIds: number[] }>();

  function recipe(recipeId: number) {
    let row = dishes.get(recipeId);
    if (!row) {
      row = {
        recipeId, isSaved: saved.has(recipeId), favourite: hearts.has(recipeId),
        rating: null, timesCooked: 0, lastCookedAt: null,
      };
      dishes.set(recipeId, row);
    }
    return row;
  }

  for (const id of saved) recipe(id);
  for (const event of signals.history) {
    const ids = event.dishes.map((dish) => dish.recipeId).sort((a, b) => a - b);
    for (const id of ids) count(recipe(id), event.cookedAt);
    if (event.kind !== 'meal') continue;
    const key = targetKey({ kind: 'meal', recipeIds: ids });
    const meal = meals.get(key) ?? { recipeIds: ids, timesCooked: 0, lastCookedAt: null };
    count(meal, event.cookedAt);
    meals.set(key, meal);
    for (const { key, firstId, secondId } of recipePairs(ids)) {
      const pair = pairs.get(key) ?? { firstId, secondId, timesTogether: 0 };
      pair.timesTogether++;
      pairs.set(key, pair);
    }
  }
  for (const item of signals.feedback) {
    if (item.kind === 'dish') recipe(item.recipeIds[0]).rating = item.rating;
  }

  return {
    recipes: Array.from(dishes.values(), (row) => ({
      ...row,
      daysSinceLastCooked: daysSinceCooked(row.lastCookedAt, now),
    })).sort((a, b) => a.recipeId - b.recipeId),
    pairs: [...pairs.values()],
    meals: [...meals.values()],
    mealFeedback: signals.feedback.filter((item) => item.kind === 'meal'),
    positiveFeedback: signals.feedback.filter((item) => item.rating === 'like'),
    negativeFeedback: signals.feedback.filter((item) => item.rating === 'dislike'),
  };
}
