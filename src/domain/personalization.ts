export interface RecommendationTarget {
  kind: 'dish' | 'meal';
  recipeIds: readonly number[];
}

export type Rating = 'like' | 'dislike';

export interface Feedback extends RecommendationTarget {
  rating: Rating;
  updatedAt: number;
}

export interface Favourite {
  recipeId: number;
  createdAt: number;
}

export interface CookingContext {
  source: 'recipe' | 'kitchen' | 'quick';
  surprise: boolean;
  categoryFiltered: boolean;
}

export interface CookedDish {
  recipeId: number;
  name: string;
  categoryId: number;
  categoryName: string;
}

export interface CookingEvent extends CookingContext {
  id: number;
  cookedAt: number;
  kind: RecommendationTarget['kind'];
  dishes: CookedDish[];
}

export type CookingInput = CookingContext & RecommendationTarget;

export function validateTarget({ kind, recipeIds }: RecommendationTarget) {
  if (!recipeIds.length || (kind === 'dish' && recipeIds.length !== 1)
    || recipeIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
    || new Set(recipeIds).size !== recipeIds.length) {
    throw new Error('Choose distinct saved recipes for this dish or meal.');
  }
}

// A one-category meal and an individual dish still have separate ratings.
export function targetKey(target: RecommendationTarget) {
  validateTarget(target);
  return `${target.kind}:${[...target.recipeIds].sort((a, b) => a - b).join(',')}`;
}

export function daysSinceCooked(lastCookedAt: number | null, referenceTime: number) {
  return lastCookedAt === null ? null : Math.max(0, Math.floor((referenceTime - lastCookedAt) / 86_400_000));
}

// Each unordered pair contributes once, even in a meal with more than two dishes.
export function* recipePairs(ids: readonly number[]) {
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const firstId = Math.min(ids[i], ids[j]);
      const secondId = Math.max(ids[i], ids[j]);
      yield { firstId, secondId, key: `${firstId},${secondId}` };
    }
  }
}
