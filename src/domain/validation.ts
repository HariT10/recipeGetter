export function cleanName(value: string): string {
  const name = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (!name || name.includes('\0')) {
    throw new Error('A non-empty name without null characters is required.');
  }
  return name;
}

export function normalizeIngredientName(value: string): string {
  return cleanName(value).toLowerCase();
}

export function validateQuantity(quantity: number, source: 'inventory' | 'recipe'): void {
  if (!Number.isFinite(quantity)) {
    throw new Error('Quantity must be finite.');
  }
  if (source === 'recipe' && quantity <= 0) {
    throw new Error('Recipe quantities must be positive.');
  }
  if (quantity < 0) {
    throw new Error('Stock cannot be negative.');
  }
}
