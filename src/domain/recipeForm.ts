import {
  type FlexibleAmount, type Category, type Ingredient, type NamedIngredient, type NamedRecipeInput, type Recipe, type RecipeCard, type Unit, units,
} from './models';
import { cleanName, normalizeIngredientName, normalizeSpacing, parseDecimal, quantityText } from './validation';

export interface IngredientDraft {
  key: number;
  name: string;
  amount: string;
  unit: Unit | FlexibleAmount | null;
}

export interface RecipeDraft {
  name: string;
  categoryId: number | null;
  lines: IngredientDraft[];
  instructions: string;
}

export type LineErrors = Partial<Record<'name' | 'amount' | 'unit', string>>;
export interface FormErrors {
  name?: string;
  category?: string;
  ingredients?: string;
  lines: Record<number, LineErrors>;
}

export function blankLine(key: number): IngredientDraft {
  return { key, name: '', amount: '', unit: null };
}

export function makeDraft(recipe: Recipe | null, ingredients: Ingredient[]): RecipeDraft {
  const names = new Map(ingredients.map(({ id, name }) => [id, name]));
  return {
    name: recipe?.name ?? '',
    categoryId: recipe?.categoryId ?? null,
    instructions: recipe?.instructions ?? '',
    lines: recipe ? recipe.ingredients.map((line, key) => ({
      key,
      name: names.get(line.ingredientId) ?? '',
      amount: line.quantity === null ? '' : quantityText(line.quantity),
      unit: line.unit,
    })) : [blankLine(0)],
  };
}

function searchKey(text: string) {
  return normalizeSpacing(text).toLowerCase();
}

export function filterRecipes(cards: RecipeCard[], query: string, categoryId: number | null) {
  const term = searchKey(query);
  return cards.filter((card) =>
    (categoryId === null || card.categoryId === categoryId) && searchKey(card.name).includes(term),
  );
}

export function categoryNameError(name: string, items: Category[], editingId?: number) {
  const key = searchKey(name);
  if (!key || key.includes('\0')) return 'Enter a category name.';
  if (items.some((item) => item.id !== editingId && searchKey(item.name) === key)) {
    return 'This category already exists.';
  }
}

export function validateDraft(draft: RecipeDraft): { errors: FormErrors; input: NamedRecipeInput | null } {
  const errors: FormErrors = { lines: {} };
  const seen = new Set<string>();
  const ingredients: NamedIngredient[] = [];
  if (!searchKey(draft.name) || draft.name.includes('\0')) errors.name = 'Enter a recipe name.';
  if (draft.categoryId === null) errors.category = 'Choose a category.';
  const started = draft.lines.filter((line) => line.name.trim() || line.amount.trim() || line.unit !== null);
  if (!started.length) errors.ingredients = 'Add at least one ingredient.';

  // Keep field-level guidance on the first card when the entire form is blank.
  const lines = started.length ? started : draft.lines.slice(0, 1);
  for (const line of lines) {
    const issues: LineErrors = {};
    const name = searchKey(line.name);
    if (!name || name.includes('\0')) issues.name = 'Enter an ingredient name.';
    else if (seen.has(name)) issues.name = 'Already added. Combine the amounts in one row.';
    else seen.add(name);

    if (line.unit === 'As needed' || line.unit === 'To taste') {
      if (line.amount.trim()) issues.amount = 'Clear the amount or choose a measurement.';
      if (Object.keys(issues).length) errors.lines[line.key] = issues;
      else ingredients.push({ name: normalizeIngredientName(line.name), quantity: null, unit: line.unit });
      continue;
    }
    const quantity = parseDecimal(line.amount);
    if (quantity === null || quantity <= 0) {
      issues.amount = 'Enter a number above zero.';
    }
    if (!line.unit || !units.includes(line.unit)) issues.unit = 'Choose a unit.';
    if (Object.keys(issues).length) errors.lines[line.key] = issues;
    else if (line.unit && quantity !== null) {
      ingredients.push({ name: normalizeIngredientName(line.name), quantity, unit: line.unit });
    }
  }

  if (errors.name || draft.categoryId === null || errors.ingredients || Object.keys(errors.lines).length) {
    return { errors, input: null };
  }
  return {
    errors,
    input: {
      name: cleanName(draft.name),
      categoryId: draft.categoryId,
      instructions: draft.instructions.trim() || null,
      ingredients,
    },
  };
}
