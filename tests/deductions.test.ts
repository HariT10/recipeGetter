import { expect, test } from '@jest/globals';

import { type CookingLine, reviewDeductions } from '@/domain/deductions';
import type { Unit } from '@/domain/models';

function line(quantity: number, unit: Unit, available: number, stockUnit: Unit | null): CookingLine {
  return {
    ingredientId: 1, recipeId: 1, name: 'ingredient', quantity, unit, available, stockUnit,
    stocked: 1, staple: 0, revision: null,
  };
}

test.each([
  [100, 'g', 0.3, 'kg', 0.2], [0.25, 'kg', 300, 'g', 50],
  [1.5, 'cup', 0.5, 'L', 0.125], [125, 'ml', 1, 'cup', 0.5], [0.125, 'L', 130, 'ml', 5],
  [1.5, 'tbsp', 5, 'tsp', 0.5], [3, 'tsp', 2, 'tbsp', 1], [1, 'tsp', 1, 'tbsp', 2 / 3],
  [0.1, 'count', 0.3, null, 0.2], [0.15, 'pinch', 0.25, 'pinch', 0.1],
  [0.125, 'pinch', 0.125, 'pinch', 0],
] as const)('uses %s %s from %s %s without changing the stock unit', (used, unit, available, stockUnit, remaining) => {
  const plan = reviewDeductions([line(used, unit, available, stockUnit)]);
  expect(plan.canDeduct).toBe(true);
  expect(plan.deductions).toMatchObject([{ remaining, stockUnit, used: String(used), unit }]);
});

test.each([['cup', 'kg'], ['g', 'tbsp'], ['pinch', 'tsp'], ['count', 'pinch'], ['pinch', null]] as const)(
  'skips incompatible %s and %s without inventing an amount',
  (unit, stockUnit) => {
    const plan = reviewDeductions([line(1, unit, 20, stockUnit)]);
    expect(plan.canDeduct).toBe(false);
    expect(plan.rows).toMatchObject([{ status: 'skipped', remaining: 20 }]);
  },
);

test('shared mixed measurements total once per compatible dimension', () => {
  const lines = [
    line(0.1, 'cup', 0.2, 'cup'), { ...line(1, 'tbsp', 0.2, 'cup'), recipeId: 2 },
    { ...line(2, 'tsp', 0.2, 'cup'), recipeId: 3 }, { ...line(30, 'g', 0.2, 'cup'), recipeId: 4 },
  ];
  const plan = reviewDeductions(lines);
  expect(plan.deductions).toMatchObject([{ unit: 'ml', used: '50', remaining: 0 }]);
  expect(plan.rows[1].status).toBe('skipped');
  expect(lines[0].available).toBe(0.2);
});

test('a tiny shortage or known zero requires editing or skipping, never clamping', () => {
  const lines = [line(0.1, 'cup', 24.9999999, 'ml'), { ...line(1, 'pinch', 0, 'pinch'), ingredientId: 2 }];
  const plan = reviewDeductions(lines);
  expect(plan.rows.map((row) => row.status)).toEqual(['insufficient', 'insufficient']);
  const edited = reviewDeductions(lines, { '1:ml': { amount: '0.05' }, '2:pinch': { excluded: true } });
  expect(edited.canDeduct).toBe(true);
  expect(edited.deductions).toMatchObject([{ remaining: 12.4999999 }]);
});

test.each(['', ' ', '0', '-1', '1e2', '∞', '1..2', '2 g', '9'.repeat(310)])(
  'invalid usage at index %# blocks the entire update',
  (value) => {
    const plan = reviewDeductions([line(1, 'g', 2, 'g')], { '1:g': { amount: value } });
    expect(plan.canDeduct).toBe(false);
    expect(plan.rows[0].status).toBe('invalid');
  },
);
