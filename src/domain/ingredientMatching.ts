import {
  type Amount, amount, type BaseUnit, decimal, decimalPlaces, type Requirement, sumRequirements,
} from './measurements';
import type { FlexibleAmount, InventoryItem, PantryStaple, Recipe } from './models';

export type IngredientSource =
  | { type: 'kitchen'; inventory: readonly InventoryItem[] }
  | { type: 'quick'; ingredientIds: readonly number[] };

export type Dish = Pick<Recipe, 'id' | 'name' | 'categoryId' | 'ingredients'>;

export type IngredientCheck = {
  ingredientId: number;
  required: string;
  unit: BaseUnit | FlexibleAmount;
} & (
  | { state: 'VERIFIED' | 'MISSING' | 'UNKNOWN' }
  | { state: 'INCOMPATIBLE'; stockUnit: BaseUnit }
  | { state: 'INSUFFICIENT'; shortfall: string }
);

export interface Recommendation {
  dishes: Dish[];
  status: 'READY' | 'CHECK_QUANTITIES' | 'NEAR_MATCH';
  checks: IngredientCheck[];
}

function check(line: Requirement, stock: Amount | null | undefined, places: number): IngredientCheck {
  const { ingredientId, unit, quantity } = line;
  const need = { ingredientId, unit, required: decimal(quantity, places) };
  if (stock === undefined) return { ...need, state: 'MISSING' };
  if (stock === null) return { ...need, state: 'UNKNOWN' };
  // A recorded zero means none, including a unitless zero for measured food.
  if (stock.quantity === BigInt(0)) return { ...need, state: 'INSUFFICIENT', shortfall: need.required };
  if (stock.unit !== unit) return { ...need, state: 'INCOMPATIBLE', stockUnit: stock.unit };
  if (stock.quantity < quantity) {
    return { ...need, state: 'INSUFFICIENT', shortfall: decimal(quantity - stock.quantity, places) };
  }
  return { ...need, state: 'VERIFIED' };
}

export function createMatcher(recipes: readonly Dish[], source: IngredientSource, staples: readonly PantryStaple[]) {
  let places = 0;
  for (const recipe of recipes) {
    for (const line of recipe.ingredients) if (line.quantity !== null) places = Math.max(places, decimalPlaces(line.quantity));
  }

  // A missing key means absent. A null entry is present with no known amount.
  const stock = new Map<number, Amount | null>();
  for (const item of staples) {
    if (item.enabled) stock.set(item.ingredientId, null);
  }
  if (source.type === 'quick') {
    for (const id of source.ingredientIds) stock.set(id, null);
  } else {
    for (const item of source.inventory) {
      if (item.quantity !== null) places = Math.max(places, decimalPlaces(item.quantity));
    }
    for (const item of source.inventory) {
      stock.set(item.ingredientId, item.quantity === null ? null : amount(item.quantity, item.unit, places));
    }
  }

  const lines = new Map(recipes.map((recipe) => [
    recipe.id,
    recipe.ingredients.flatMap(({ ingredientId, quantity, unit }) => quantity === null ? [] : [{
      ingredientId, ...amount(quantity, unit, places),
    }]),
  ]));

  return function match(dishes: Dish[]): Recommendation {
    const totals = sumRequirements(dishes.map((dish) => lines.get(dish.id) ?? []));
    const checks = Array.from(totals.values(), (need) => check(need, stock.get(need.ingredientId), places));
    const present = new Set(checks.map(item => item.ingredientId));
    for (const dish of dishes) {
      for (const { ingredientId, quantity, unit } of dish.ingredients) {
        if (quantity !== null || present.has(ingredientId)) continue;
        present.add(ingredientId);
        const item = stock.get(ingredientId);
        checks.push({ ingredientId, unit, required: '',
          state: item === undefined || item?.quantity === BigInt(0) ? 'MISSING' : 'VERIFIED' });
      }
    }
    const blocked = checks.some((item) => item.state === 'MISSING' || item.state === 'INSUFFICIENT');
    const verified = checks.every((item) => item.state === 'VERIFIED');
    return { dishes, checks, status: blocked ? 'NEAR_MATCH' : verified ? 'READY' : 'CHECK_QUANTITIES' };
  };
}
