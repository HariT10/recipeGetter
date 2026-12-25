import { expect, test } from '@jest/globals';

import {
  describeStock, filterStock, namedEntries, type Stock, stockDraft, stapleNameError, validateStock,
} from '@/domain/kitchen';
import { type Unit, units } from '@/domain/models';

const stock: Stock[] = [
  { ingredientId: 9, name: 'brown rice', quantity: 0.5, unit: 'kg' },
  { ingredientId: 2, name: 'spinach', quantity: null, unit: null },
];
const blank = { name: ' Black  PEPPER ', amount: '', unit: null };

test('name-only, zero and unitless inventory remain distinct', () => {
  expect(validateStock(blank, stock).input).toEqual({ name: 'black pepper', quantity: null, unit: null });
  expect(validateStock({ ...blank, amount: '0' }, stock).input).toMatchObject({ quantity: 0, unit: null });
  expect(validateStock({ ...blank, amount: '.5' }, stock).input).toMatchObject({ quantity: 0.5, unit: null });
  expect(describeStock(stock[1])).toBe('Quantity unknown');
  expect(describeStock({ ingredientId: 1, quantity: 0, unit: null })).toBe('0');
});

test.each(units)('supports fractional amounts in %s', (unit) => {
  const result = validateStock({ ...blank, amount: ' 3,75 ', unit }, stock);
  expect(result.input).toEqual({ name: 'black pepper', quantity: 3.75, unit });
});

test.each([1.25e-7, 2.3e21, Number.MIN_VALUE, Number.MAX_VALUE])(
  'the saved amount %p reopens as a valid, editable decimal',
  (quantity) => {
    const item = { ingredientId: 12, name: 'oil', quantity, unit: 'L' } as const;
    const draft = stockDraft(item);
    expect(draft.amount).not.toMatch(/e/i);
    expect(describeStock(item)).toBe(`${draft.amount} L`);
    expect(validateStock(draft, [item], 12).input?.quantity).toBe(quantity);
  },
);

test.each(['-0.1', '1,2,3', '1.0.2', '1e3', '0x20', '3 kg', 'NaN', 'Infinity', '9'.repeat(310), '0.' + '0'.repeat(330) + '1'])(
  'blocks invalid amount at index %#',
  (amount) => {
    const result = validateStock({ ...blank, amount }, stock);
    expect(result.input).toBeNull();
    expect(result.errors.amount).toBeDefined();
  },
);

test('a unit requires an amount and must be one of the supported choices', () => {
  expect(validateStock({ ...blank, unit: 'ml' }, stock).input).toBeNull();
  const invalid = validateStock({ ...blank, amount: '1', unit: 'cups' as Unit }, stock);
  expect(invalid.input).toBeNull();
  expect(invalid.errors.unit).toBeDefined();
});

test('normalized names reject duplicates on add and edit while allowing the original item', () => {
  const draft = { ...blank, name: 'ＢＲＯＷＮ   Rice' };
  expect(validateStock(draft, stock).input).toBeNull();
  expect(validateStock(draft, stock, 2).input).toBeNull();
  expect(validateStock(draft, stock, 9).input).toMatchObject({ name: 'brown rice' });
  expect(stockDraft(stock[0])).toEqual({ name: 'brown rice', amount: '0.5', unit: 'kg' });
  expect(stapleNameError(draft.name, [{ name: 'brown rice', ingredientId: 9, enabled: false }])).toBeDefined();
});

test.each(['   ', '\u0000', 'red\u0000onion'])('invalid ingredient name at index %#', (name) => {
  expect(validateStock({ ...blank, name }, stock).input).toBeNull();
  expect(stapleNameError(name, [])).toBeDefined();
});

test('search only includes tracked ingredients and keeps catalogue order', () => {
  const rows = namedEntries([
    { id: 9, name: 'brown rice' }, { id: 1, name: 'rice flour' }, { id: 2, name: 'spinach' },
  ], [
    { ingredientId: 2, quantity: null, unit: null },
    { ingredientId: 9, quantity: 0.5, unit: 'kg' },
  ]);
  expect(filterStock(rows, '  ')).toEqual(stock);
  expect(filterStock(rows, '  BROWN  ＲＩＣＥ')).toEqual([stock[0]]);
  expect(filterStock(rows, 'flour')).toEqual([]);
});
