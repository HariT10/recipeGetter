import { expect, test } from '@jest/globals';

import { ingredientMatches } from '@/domain/ingredients';
import type { Unit } from '@/domain/models';
import { blankLine, categoryNameError, type RecipeDraft, validateDraft } from '@/domain/recipeForm';

const draft: RecipeDraft = {
  name: '  Garlic   bread ',
  categoryId: 1,
  instructions: '  ',
  lines: [{ key: 3, name: ' Garlic  salt ', amount: '0,25', unit: 'g' }],
};

test('a decimal comma is accepted and blank instructions are optional', () => {
  expect(validateDraft(draft).input).toEqual({
    name: 'Garlic bread',
    categoryId: 1,
    instructions: null,
    ingredients: [{ name: 'garlic salt', quantity: 0.25, unit: 'g' }],
  });
});

test.each(['0', '-1', '1.2.3', '1,2,3', '1e3', '2 g', '9'.repeat(310)])(
  'invalid quantity at index %#: the error stays with the ingredient key',
  (amount) => {
    const result = validateDraft({ ...draft, lines: [{ ...draft.lines[0], amount }] });
    expect(result.input).toBeNull();
    expect(result.errors.lines[3].amount).toBeDefined();
  },
);

test('removing the last ingredient requires a replacement before saving', () => {
  const result = validateDraft({ ...draft, lines: [] });
  expect(result.input).toBeNull();
  expect(result.errors.ingredients).toBeDefined();
});

test('empty cards are skipped wherever they occur, but a recipe of only empty cards cannot save', () => {
  const blanks = [blankLine(1), { ...blankLine(5), name: '  ', amount: '\t' }];
  const mixed = { ...draft, lines: [blanks[0], ...draft.lines, blanks[1]] };
  expect(validateDraft(mixed)).toEqual(validateDraft(draft));
  const empty = validateDraft({ ...draft, lines: blanks });
  expect(empty.input).toBeNull();
  expect(empty.errors.ingredients).toBeDefined();
  expect(empty.errors.lines[5]).toBeUndefined();
});

test.each([
  { name: 'pepper' }, { amount: '.25' }, { unit: 'g' as const },
  { name: 'pepper', amount: '1', unit: 'scoop' as Unit },
])('a started or unsupported ingredient at index %# still blocks saving', (patch) => {
  const result = validateDraft({ ...draft, lines: [...draft.lines, { ...blankLine(7), ...patch }] });
  expect(result.input).toBeNull();
  expect(Object.keys(result.errors.lines)).toEqual(['7']);
});

test('duplicate detection treats equivalent Unicode names as the same ingredient', () => {
  const result = validateDraft({
    ...draft,
    lines: [...draft.lines, { key: 5, name: 'ＧＡＲＬＩＣ SALT', amount: '1', unit: 'kg' }],
  });
  expect(result.input).toBeNull();
  expect(result.errors.lines[5].name).toBeDefined();
  expect(result.errors.lines[3]).toBeUndefined();
});

test('autocomplete ranks prefix matches first and hides suggestions on a blank search', () => {
  const items = [{ id: 1, name: 'garlic salt' }, { id: 2, name: 'salt' }];
  expect(ingredientMatches(items, ' SAL ')).toEqual([items[1], items[0]]);
  expect(ingredientMatches(items, '   ')).toEqual([]);
});

test('a case-only category rename is allowed only for the original category', () => {
  const groups = [{ id: 4, name: 'Side dish', isDefault: false }];
  expect(categoryNameError('Side Dish', groups, 4)).toBeUndefined();
  expect(categoryNameError(' SIDE   dish ', groups)).toBeDefined();
});
