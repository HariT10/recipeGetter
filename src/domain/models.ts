export type Unit = 'g' | 'kg' | 'ml' | 'L' | 'count';

export interface Category {
  id: number;
  name: string;
  isDefault: boolean;
}

export interface Ingredient {
  id: number;
  name: string;
}

export interface RecipeIngredient {
  ingredientId: number;
  quantity: number;
  unit: Unit;
}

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

export type InventoryItem = { ingredientId: number } & (
  | { quantity: null; unit: null }
  | { quantity: number; unit: Unit | null }
);

export interface PantryStaple {
  ingredientId: number;
  enabled: boolean;
}
