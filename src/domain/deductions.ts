import { amount, decimalPlaces, inUnit, type Requirement, sumRequirements } from './measurements';
import type { RecipeIngredient, Unit } from './models';
import { parseDecimal } from './validation';

export const undoWindowMs = 8000;

export type CookingLine = RecipeIngredient & {
  recipeId: number;
  name: string;
  stocked: number;
  staple: number;
  available: number | null;
  stockUnit: Unit | null;
  revision: string | null;
}

export type UsageEdits = Record<string, { amount?: string; excluded?: boolean }>;

export interface UsageRow {
  key: string;
  ingredientId: number;
  name: string;
  available: number | null;
  stockUnit: Unit | null;
  used: string;
  unit: RecipeIngredient['unit'];
  remaining: number | null;
  status: 'ready' | 'excluded' | 'skipped' | 'invalid' | 'insufficient';
  reason?: string;
}

type MeasuredLine = CookingLine & { quantity: number };

function review(
  line: MeasuredLine, total: Requirement, places: number, key: string, edit?: UsageEdits[string],
): UsageRow {
  const { ingredientId, name, available, stockUnit, unit } = line;
  const row: UsageRow = {
    key, ingredientId, name, available, stockUnit, unit, remaining: available, status: 'ready',
    used: edit?.amount ?? inUnit(total.quantity, places, unit),
  };
  if (available === null) {
    const reason = line.staple ? 'Pantry staple with no recorded amount.'
      : line.stocked ? 'Quantity unknown.' : 'Missing from My Kitchen.';
    return { ...row, status: 'skipped', reason };
  }
  // Keep the exact aggregated requirement until the final SQLite conversion.
  let deduction = total.quantity;
  if (edit?.amount !== undefined && !edit.excluded) {
    const used = parseDecimal(edit.amount);
    if (used === null || used <= 0) {
      return { ...row, status: 'invalid', remaining: null, reason: 'Enter an amount above zero or skip this ingredient.' };
    }
    places = Math.max(places, decimalPlaces(used));
    deduction = amount(used, unit, places).quantity;
  }
  const stock = amount(available, stockUnit, places);
  if (stock.unit !== total.unit) {
    return { ...row, status: 'skipped', reason: 'The units cannot be converted.' };
  }
  if (edit?.excluded) return { ...row, status: 'excluded', reason: 'Excluded from this update.' };
  const difference = stock.quantity - deduction;
  if (difference < BigInt(0)) {
    return { ...row, status: 'insufficient', remaining: null, reason: 'Not enough in stock. Edit the amount or skip this ingredient.' };
  }
  const remaining = Number(inUnit(difference, places, row.stockUnit));
  if (remaining >= available || (difference > BigInt(0) && remaining === 0)) {
    return { ...row, status: 'invalid', remaining: null, reason: 'This amount is too small to store accurately.' };
  }
  return { ...row, remaining };
}

// Group by ingredient and compatible dimension, exactly as the matcher does.
// At most one dimension of any ingredient can match its inventory entry.
export function reviewDeductions(lines: readonly CookingLine[], edits: UsageEdits = {}) {
  const measured = lines.filter((line): line is MeasuredLine => line.quantity !== null);
  const places = measured.reduce((max, line) =>
    Math.max(max, decimalPlaces(line.quantity), decimalPlaces(line.available ?? 0)), 0);
  const sources = new Map<string, MeasuredLine>();
  const normalized = measured.map((line) => {
    const value = amount(line.quantity, line.unit, places);
    const key = `${line.ingredientId}:${value.unit}`;
    const previous = sources.get(key);
    // Keep a common recipe unit for editing, otherwise use grams or millilitres.
    sources.set(key, previous && previous.unit !== line.unit ? { ...line, unit: value.unit } : line);
    return { ingredientId: line.ingredientId, ...value };
  });
  const rows = Array.from(sumRequirements([normalized]), ([key, total]) =>
    review(sources.get(key)!, total, places, key, edits[key]));
  const skipped = new Set<number>();
  for (const line of lines) {
    if (line.quantity !== null || skipped.has(line.ingredientId)) continue;
    skipped.add(line.ingredientId);
    rows.push({ ...line, key: line.ingredientId + ':optional', status: 'skipped',
      remaining: line.available, used: '', reason: 'No fixed amount to deduct.' });
  }
  const deductions = rows.filter((row) => row.status === 'ready');
  const blocked = rows.some((row) => row.status === 'invalid' || row.status === 'insufficient');
  return { rows, deductions, blocked, canDeduct: !blocked && deductions.length > 0 };
}
