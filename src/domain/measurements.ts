import type { Unit } from './models';
import { quantityText } from './validation';

export type BaseUnit = 'g' | 'ml' | 'count' | 'pinch';
export type Amount = { quantity: bigint; unit: BaseUnit };
export type Requirement = Amount & { ingredientId: number };

// Compare only within a dimension. Pinches have no fixed volume.
const conversions: Record<Unit, readonly [base: BaseUnit, factor: number]> = {
  g: ['g', 1], kg: ['g', 1000],
  ml: ['ml', 1], L: ['ml', 1000], cup: ['ml', 250], tbsp: ['ml', 15], tsp: ['ml', 5],
  count: ['count', 1], pinch: ['pinch', 1],
};

// Use one decimal scale for this search. The SQLite numbers have already
// been rounded to doubles. Sum their decimal representations without adding
// binary floating-point error or rounding a small shortfall away.
export function decimalPlaces(value: number) {
  return quantityText(value).split('.')[1]?.length ?? 0;
}

export function amount(quantity: number, unit: Unit | null, places: number): Amount {
  const [whole, fraction = ''] = quantityText(quantity).split('.');
  const scaled = BigInt(whole + fraction.padEnd(places, '0'));
  const [base, factor] = conversions[unit ?? 'count'];
  return { unit: base, quantity: scaled * BigInt(factor) };
}

export function decimal(value: bigint, places: number) {
  if (!places) return String(value);
  const digits = String(value).padStart(places + 1, '0');
  const fraction = digits.slice(-places).replace(/0+$/, '');
  return digits.slice(0, -places) + (fraction ? '.' + fraction : '');
}

export function sumRequirements(groups: readonly Requirement[][]) {
  const totals = new Map<string, Requirement>();
  for (const group of groups) {
    for (const line of group) {
      const key = `${line.ingredientId}:${line.unit}`;
      const previous = totals.get(key);
      if (previous) previous.quantity += line.quantity;
      else totals.set(key, { ...line });
    }
  }
  return totals;
}

// Divide in decimal space before converting to SQLite REAL. A tablespoon can
// produce a repeating fraction. Keep at least 18 significant digits even for
// one scaled tick divided by the largest conversion factor (1000).
export function inUnit(value: bigint, places: number, unit: Unit | null) {
  const factor = BigInt(conversions[unit ?? 'count'][1]);
  const extra = 21;
  return decimal(value * BigInt('1' + '0'.repeat(extra)) / factor, places + extra);
}
