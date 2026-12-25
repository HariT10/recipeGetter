import { amount, decimal, decimalPlaces } from './measurements';
import {
  type Ingredient, type InventoryItem, type NamedInventoryItem, type PantryStaple, type Unit, units,
} from './models';
import { normalizeIngredientName, normalizeSpacing, parseDecimal, quantityText } from './validation';

// Match the names seeded in version 2. Their IDs vary when upgrading a kitchen.
export const defaultStapleNames: readonly string[] = [
  'black pepper', 'cooking oil', 'cumin', 'paprika', 'salt', 'sugar', 'turmeric',
];

const steps: Record<Unit, number> = {
  g: 25, kg: 0.1, ml: 50, L: 0.1, count: 1, pinch: 1, cup: 0.25, tbsp: 0.25, tsp: 0.25,
};

export function adjustedQuantity(item: InventoryItem & { quantity: number }, direction: 1 | -1) {
  const step = steps[item.unit ?? 'count'];
  const places = Math.max(decimalPlaces(item.quantity), decimalPlaces(step));
  // Scale both numbers without converting the saved unit.
  const ticks = (value: number) => amount(value, null, places).quantity;
  const next = ticks(item.quantity) + BigInt(direction) * ticks(step);
  return next <= BigInt(0) ? 0 : Number(decimal(next, places));
}

export type Stock = InventoryItem & { name: string };
export type Staple = PantryStaple & { name: string };

export function namedEntries<T extends InventoryItem | PantryStaple>(items: Ingredient[], rows: T[]) {
  const byId = new Map(rows.map((row) => [row.ingredientId, row]));
  // The ingredient catalogue is already sorted by name.
  return items.flatMap(({ id, name }) => {
    const entry = byId.get(id);
    return entry ? [{ ...entry, name }] : [];
  });
}

export function filterStock(stock: Stock[], query: string) {
  const term = normalizeSpacing(query).toLowerCase();
  return stock.filter(({ name }) => name.includes(term));
}

export function describeStock({ quantity, unit }: InventoryItem) {
  if (quantity === null) return 'Quantity unknown';
  if (unit === 'count') return quantityText(quantity) + (quantity === 1 ? ' piece' : ' pieces');
  return unit ? `${quantityText(quantity)} ${unit}` : quantityText(quantity);
}

export interface StockDraft {
  name: string;
  amount: string;
  unit: Unit | null;
}

export function stockDraft(item?: Stock): StockDraft {
  return {
    name: item?.name ?? '',
    amount: item?.quantity == null ? '' : quantityText(item.quantity),
    unit: item?.unit ?? null,
  };
}

function nameError(value: string) {
  if (!normalizeSpacing(value) || value.includes('\0')) return 'Enter an ingredient name.';
}

export function stapleNameError(name: string, staples: Staple[]) {
  const error = nameError(name);
  if (error) return error;
  const key = normalizeIngredientName(name);
  if (staples.some((item) => item.name === key)) return 'This ingredient is already a pantry staple.';
}

export function validateStock(draft: StockDraft, stock: Stock[], editingId?: number): {
  input: NamedInventoryItem | null;
  errors: Partial<Record<keyof StockDraft, string>>;
} {
  const errors: Partial<Record<keyof StockDraft, string>> = {};
  const issue = nameError(draft.name);
  const name = issue ? '' : normalizeIngredientName(draft.name);
  if (issue) errors.name = issue;
  else if (stock.some((item) => item.ingredientId !== editingId && item.name === name)) {
    errors.name = 'Already in My Kitchen. Edit the existing ingredient instead.';
  }

  const quantity = parseDecimal(draft.amount);
  if (draft.amount.trim() && quantity === null) errors.amount = 'Enter zero or a positive number.';
  if (draft.unit !== null && !units.includes(draft.unit)) errors.unit = 'Choose a supported unit.';
  if (!draft.amount.trim() && draft.unit !== null) errors.amount = 'Enter a quantity or select No unit.';

  if (Object.keys(errors).length) return { input: null, errors };
  return {
    input: quantity === null ? { name, quantity: null, unit: null } : { name, quantity, unit: draft.unit },
    errors,
  };
}
