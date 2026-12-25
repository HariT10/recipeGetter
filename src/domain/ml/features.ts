import { type CookingEvent, daysSinceCooked, recipePairs, targetKey, validateTarget } from '../personalization';

export const dishSchema = {
  version: 'dish-v1',
  featureNames: ['logCookCount', 'logDaysSinceCooked', 'everCooked'],
} as const;

export const mealSchema = {
  version: 'meal-v1',
  featureNames: [
    'logMeanComponentCount', 'logMeanPairCount', 'logExactMealCount',
    'logDaysSinceExactMeal', 'everCookedExactMeal', 'dishCount',
  ],
} as const;

export type DishVector = readonly [logCount: number, logDays: number, everCooked: 0 | 1];
export type MealVector = readonly [
  logMeanComponentCount: number, logMeanPairCount: number, logExactMealCount: number,
  logDaysSinceExactMeal: number, everCookedExactMeal: 0 | 1, dishCount: number,
];

export function validateTimestamp(time: number) {
  if (!Number.isSafeInteger(time) || time < 0 || time > 8_640_000_000_000_000) {
    throw new RangeError('Expected a valid non-negative Unix timestamp in milliseconds.');
  }
}

// Also used for fractional means. No fitted parameters or population statistics.
export function logCount(value: number) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Expected a finite non-negative count.');
  return Math.log1p(value);
}

function append<Key>(times: Map<Key, number[]>, key: Key, time: number) {
  const existing = times.get(key);
  if (existing) existing.push(time);
  else times.set(key, [time]);
}

// The first index at or after the cutoff is the number of strictly earlier events.
// Tied timestamps have no reliable within-millisecond ordering.
function countBefore(times: readonly number[] = [], cutoff: number) {
  let start = 0;
  let end = times.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (times[middle] < cutoff) start = middle + 1;
    else end = middle;
  }
  return start;
}

function frequency(times: readonly number[] | undefined, cutoff: number): DishVector {
  const count = countBefore(times, cutoff);
  const last = count ? times?.[count - 1] : null;
  const days = daysSinceCooked(last ?? null, cutoff);
  return [logCount(count), logCount(days ?? 0), days === null ? 0 : 1];
}

// Build once per retained history snapshot. The returned functions read only
// timestamp lists and recipe identities, never ratings or current preferences.
export function createFeatureExtractor(history: readonly CookingEvent[]) {
  const dishes = new Map<number, number[]>();
  const pairs = new Map<string, number[]>();
  const meals = new Map<string, number[]>();

  for (const event of [...history].sort((a, b) => a.cookedAt - b.cookedAt)) {
    validateTimestamp(event.cookedAt);
    const ids = event.dishes.map((item) => item.recipeId);
    const key = targetKey({ kind: event.kind, recipeIds: ids });
    for (const id of ids) append(dishes, id, event.cookedAt);
    if (event.kind === 'meal') {
      append(meals, key, event.cookedAt);
      for (const pair of recipePairs(ids)) append(pairs, pair.key, event.cookedAt);
    }
  }

  function dish(recipeId: number, referenceTime: number): DishVector {
    validateTimestamp(referenceTime);
    validateTarget({ kind: 'dish', recipeIds: [recipeId] });
    return frequency(dishes.get(recipeId), referenceTime);
  }

  function meal(recipeIds: readonly number[], referenceTime: number): MealVector {
    validateTimestamp(referenceTime);
    const key = targetKey({ kind: 'meal', recipeIds });
    let componentTotal = 0;
    for (const id of recipeIds) componentTotal += countBefore(dishes.get(id), referenceTime);
    let pairTotal = 0;
    let pairCount = 0;
    for (const pair of recipePairs(recipeIds)) {
      pairTotal += countBefore(pairs.get(pair.key), referenceTime);
      pairCount++;
    }
    return [
      logCount(componentTotal / recipeIds.length),
      logCount(pairCount ? pairTotal / pairCount : 0),
      ...frequency(meals.get(key), referenceTime),
      recipeIds.length,
    ];
  }

  return { dish, meal };
}
