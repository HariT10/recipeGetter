export const units = ['g', 'kg', 'ml', 'L', 'count', 'cup', 'tbsp', 'tsp', 'pinch'] as const;
export type Unit = (typeof units)[number];

export interface Category {
  id: number;
  name: string;
  isDefault: boolean;
}

export interface Ingredient {
  id: number;
  name: string;
}

export const flexibleAmounts = ['As needed', 'To taste'] as const;
export type FlexibleAmount = typeof flexibleAmounts[number];
export type RecipeAmount = { quantity: number; unit: Unit } | { quantity: null; unit: FlexibleAmount };
export type RecipeIngredient = RecipeAmount & { ingredientId: number };

export interface RecipeInput {
  name: string;
  categoryId: number;
  instructions?: string | null;
  ingredients: readonly RecipeIngredient[];
}

export interface RecipeSummary {
  id: number;
  name: string;
  categoryId: number;
  instructions: string | null;
}

export interface Recipe extends RecipeSummary {
  ingredients: RecipeIngredient[];
}

export type NamedIngredient = RecipeAmount & { name: string };

export type NamedRecipeInput = Omit<RecipeInput, 'ingredients'> & {
  ingredients: readonly NamedIngredient[];
};

export type RecipeCard = Pick<RecipeSummary, 'id' | 'name' | 'categoryId'> & {
  ingredientCount: number;
};

type StockAmount =
  | { quantity: null; unit: null }
  | { quantity: number; unit: Unit | null };

export type InventoryItem = { ingredientId: number } & StockAmount;
export type NamedInventoryItem = { name: string } & StockAmount;

export interface PantryStaple {
  ingredientId: number;
  enabled: boolean;
}
