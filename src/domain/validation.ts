export function normalizeSpacing(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}

export function cleanName(value: string): string {
  const name = normalizeSpacing(value);
  if (!name || name.includes('\0')) {
    throw new Error('A non-empty name without null characters is required.');
  }
  return name;
}

export function normalizeIngredientName(value: string): string {
  return cleanName(value).toLowerCase();
}

// Accept a single decimal point or decimal comma from a mobile keypad.
export function parseDecimal(value: string): number | null {
  const text = value.trim().replace(',', '.');
  const fraction = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(text);
  if (fraction) {
    const whole = Number(fraction[1] ?? 0);
    const top = Number(fraction[2]);
    const bottom = Number(fraction[3]);
    if (![whole, top, bottom].every(Number.isSafeInteger) || !bottom || (fraction[1] && top >= bottom)) return null;
    return whole + top / bottom;
  }
  const symbol = /^(\d*)\s*([¼½¾])$/.exec(text);
  if (symbol) {
    const whole = Number(symbol[1]);
    return Number.isSafeInteger(whole) ? whole + ('¼½¾'.indexOf(symbol[2]) + 1) / 4 : null;
  }
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  // An amount too small for SQLite REAL must not become a known zero.
  if (number === 0 && /[1-9]/.test(text)) return null;
  return Number.isFinite(number) ? number : null;
}

// Non-negative quantities must reopen as editable decimals, even when
// Number.toString() uses exponent notation. Keep the same significant digits.
export function quantityText(value: number): string {
  const [coefficient, exponent] = String(value).split('e');
  if (!exponent) return coefficient;
  const digits = coefficient.replace('.', '');
  const point = 1 + Number(exponent);
  if (point <= 0) return '0.' + '0'.repeat(-point) + digits;
  return digits.padEnd(point, '0');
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
