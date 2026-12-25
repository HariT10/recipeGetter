import { createMatcher, type Dish, type IngredientSource, type Recommendation } from './ingredientMatching';
import type { PreferenceScorers } from './ml/ranking';
import type { PantryStaple } from './models';

export type Request =
  | { type: 'dish'; categoryId?: number | null }
  | { type: 'meal'; categoryIds: readonly number[] };

interface Search {
  recipes: readonly Dish[];
  source: IngredientSource;
  staples: readonly PantryStaple[];
  request: Request;
  preferences?: PreferenceScorers;
}

export interface Results {
  eligible: Recommendation[];
  nearMatches: Recommendation[];
  missingCategoryIds: number[];
  limited: boolean;
  personalized: boolean;
}

const mealLimit = 8;
const nearLimit = 3;
const searchBudget = 256;

export function recommendationKey({ dishes }: Pick<Recommendation, 'dishes'>) {
  return dishes.map(({ id }) => id).join('-');
}

function problems(result: Recommendation) {
  return result.checks.filter((check) => check.state === 'MISSING' || check.state === 'INSUFFICIENT').length;
}

function rank(results: Recommendation[], missingCategoryIds: number[] = [], limited = false): Results {
  const ready = results.filter((item) => item.status === 'READY');
  const unverified = results.filter((item) => item.status === 'CHECK_QUANTITIES');
  const nearMatches = results.filter((item) => item.status === 'NEAR_MATCH');
  nearMatches.sort((a, b) => problems(a) - problems(b));
  return { eligible: [...ready, ...unverified], nearMatches, missingCategoryIds, limited, personalized: false };
}

// Score only the final eligible pool. Neither meal generation nor ingredient
// checks depend on predictions. Keep the original order for ties and failures.
function personalize(results: Results, score: (ids: readonly number[]) => number): Results {
  if (results.eligible.length < 2) return results;
  try {
    const ranked = results.eligible.map((item, index) => {
      const value = score(item.dishes.map((dish) => dish.id));
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Invalid preference score.');
      return { item, index, value };
    });
    ranked.sort((a, b) => a.item.status === b.item.status
      ? b.value - a.value || a.index - b.index
      : a.index - b.index);
    if (ranked.every((entry, index) => entry.index === index)) return results;
    return { ...results, eligible: ranked.map(({ item }) => item), personalized: true };
  } catch {
    return results;
  }
}

// Vary every category in the first round. Each later round shifts the other
// categories against the largest one, visiting each tuple once without a product array.
function visitMeals(groups: Dish[][], visit: (dishes: Dish[]) => boolean) {
  if (groups.some((group) => !group.length)) return false;
  let pivot = 0;
  let size = 1;
  groups.forEach((group, index) => {
    if (group.length > groups[pivot].length) pivot = index;
    size = Math.min(searchBudget + 1, size * group.length);
  });
  for (let i = 0; i < Math.min(size, searchBudget); i++) {
    const offset = i % groups[pivot].length;
    let round = Math.floor(i / groups[pivot].length);
    let position = offset;
    let step = 0;
    const dishes = groups.map((group, index) => {
      if (index === pivot) return group[offset];
      // Carry a shift into later categories too. Otherwise two groups can
      // stay paired for the entire search when the first groups are large.
      step += round % group.length;
      position += step;
      round = Math.floor(round / group.length);
      return group[position % group.length];
    });
    if (!visit(dishes)) return i + 1 < size;
  }
  return size > searchBudget;
}

function meals(singles: Recommendation[], categoryIds: readonly number[], match: (dishes: Dish[]) => Recommendation) {
  const groups = new Map(Array.from(new Set(categoryIds), (id) => [id, [] as Recommendation[]]));
  for (const item of singles) groups.get(item.dishes[0].categoryId)?.push(item);
  const missing = [...groups.keys()].filter((id) => !groups.get(id)?.length);
  if (!groups.size || missing.length) return rank([], missing);

  const choices = Array.from(groups.values(), (group) => rank(group));
  const ready = choices.map(({ eligible }) =>
    eligible.filter((item) => item.status === 'READY').map((item) => item.dishes[0]));
  const eligible = choices.map((group) => group.eligible.map((item) => item.dishes[0]));
  const found = new Map<string, Recommendation>();
  let eligibleCount = 0;

  function evaluate(dishes: Dish[]) {
    const key = recommendationKey({ dishes });
    if (found.has(key)) return;
    const result = match(dishes);
    found.set(key, result);
    if (result.status !== 'NEAR_MATCH') eligibleCount++;
  }

  // Only individually verified dishes can form a fully verified meal.
  function consider(dishes: Dish[]) {
    evaluate(dishes);
    return eligibleCount < mealLimit;
  }
  let limited = visitMeals(ready, consider);
  if (eligibleCount < mealLimit && eligible.some((group, i) => group.length !== ready[i].length)) {
    limited = visitMeals(eligible, consider) || limited;
  }

  // Failed dishes can never improve when combined. Explain a few with the
  // best available companion in every other category, even if all are short.
  const best = choices.map(({ eligible, nearMatches }) => (eligible[0] ?? nearMatches[0]).dishes[0]);
  for (let i = 0; i < choices.length && found.size - eligibleCount < nearLimit; i++) {
    for (const item of choices[i].nearMatches) {
      const dishes = [...best];
      dishes[i] = item.dishes[0];
      evaluate(dishes);
      if (found.size - eligibleCount >= nearLimit) break;
    }
  }
  const ranked = rank([...found.values()], [], limited);
  ranked.nearMatches = ranked.nearMatches.slice(0, nearLimit);
  return ranked;
}

export function recommend({ recipes, source, staples, request, preferences }: Search): Results {
  const categories = request.type === 'meal' ? new Set(request.categoryIds) : null;
  const candidates = new Map<number, Dish>();
  for (const dish of recipes) {
    if (!dish.ingredients.length || candidates.has(dish.id)) continue;
    if (categories && !categories.has(dish.categoryId)) continue;
    if (request.type === 'dish' && request.categoryId != null && dish.categoryId !== request.categoryId) continue;
    candidates.set(dish.id, dish);
  }
  const dishes = [...candidates.values()];
  const match = createMatcher(dishes, source, staples);
  const singles = dishes.map((dish) => match([dish]));
  const results = request.type === 'meal' ? meals(singles, request.categoryIds, match) : rank(singles);
  const score = preferences?.[request.type];
  return score ? personalize(results, score) : results;
}

// The caller supplies the random draw, keeping the engine deterministic in tests.
export function surpriseMe(results: Results, random: () => number, previousKey?: string) {
  const choices = results.eligible.filter((item) => item.status !== 'NEAR_MATCH');
  const pool = choices.length > 1 ? choices.filter((item) => recommendationKey(item) !== previousKey) : choices;
  if (!pool.length) return null;
  const index = Math.floor(random() * pool.length);
  return pool[Math.max(0, Math.min(index, pool.length - 1))] ?? null;
}
