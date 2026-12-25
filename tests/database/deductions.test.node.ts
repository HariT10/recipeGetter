import { afterEach, beforeEach, expect, test } from '@jest/globals';

import { initializeDatabase } from '@/database/migrations';
import { reviewDeductions } from '@/domain/deductions';
import type { NamedIngredient } from '@/domain/models';
import type { CookingInput } from '@/domain/personalization';
import { cookingHistory } from '@/repositories/cookingHistory';
import { previewCooking } from '@/repositories/deductions';
import { inventory } from '@/repositories/inventory';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
const now = 10_000;
const onion = { name: 'onion', quantity: 2, unit: 'count' } as const;
const rice = { name: 'rice', quantity: 150, unit: 'g' } as const;

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
});
afterEach(() => db.sqlite.close());

async function dish(...ingredients: NamedIngredient[]): Promise<CookingInput> {
  const id = await recipes.create(db, { name: 'Pilaf', categoryId: 1, ingredients });
  return { kind: 'dish', recipeIds: [id], source: 'recipe', surprise: false, categoryFiltered: false };
}

async function prepared(input: CookingInput) {
  return { preview: await previewCooking(db, input), deductions: {} };
}

const changes = () => db.getAllAsync('SELECT * FROM cooking_deductions');

test('a meal combines shared onions and mixed units once, preserves zero and restores exact original stock', async () => {
  const first = await dish(onion, rice);
  const second = await recipes.create(db, {
    name: 'Side', categoryId: 2,
    ingredients: [{ ...onion, quantity: 1 }, { ...rice, quantity: 0.15, unit: 'kg' }],
  });
  const input: CookingInput = {
    ...first, kind: 'meal', source: 'kitchen', categoryFiltered: true, recipeIds: [...first.recipeIds, second],
  };
  const a = await inventory.saveByName(db, { ...onion, quantity: 3, unit: null });
  const b = await inventory.saveByName(db, { ...rice, quantity: 0.4, unit: 'kg' });
  const before = await inventory.list(db);
  const confirmation = await prepared(input);
  expect(reviewDeductions(confirmation.preview.lines).rows).toMatchObject([
    { used: '3', remaining: 0 }, { used: '300', remaining: 0.1 },
  ]);
  const event = await cookingHistory.record(db, input, now, confirmation);
  expect(await inventory.get(db, a)).toEqual({ ingredientId: a, quantity: 0, unit: null });
  expect(await inventory.get(db, b)).toEqual({ ingredientId: b, quantity: 0.1, unit: 'kg' });
  expect(await changes()).toHaveLength(2);
  expect(await cookingHistory.list(db)).toMatchObject([{ id: event, kind: 'meal' }]);
  const unrelated = await inventory.saveByName(db, { name: 'sugar', quantity: 4, unit: 'tsp' });
  expect(await cookingHistory.undo(db, event, now + 7999)).toBe(true);
  expect(await cookingHistory.undo(db, event, now + 7999)).toBe(false);
  expect(await inventory.list(db)).toEqual(expect.arrayContaining(before));
  expect(await inventory.get(db, unrelated)).toMatchObject({ quantity: 4 });
  expect(await cookingHistory.list(db)).toEqual([]);
  expect(await changes()).toEqual([]);
});

test('short stock blocks all writes until adjusted or excluded. Actual edits survive until history deletion', async () => {
  const input = await dish(onion, rice);
  const a = await inventory.saveByName(db, { ...onion, quantity: 1 });
  const b = await inventory.saveByName(db, rice);
  const confirmation = await prepared(input);
  const original = await inventory.list(db);
  await expect(cookingHistory.record(db, input, now, confirmation)).rejects.toThrow(/amounts/);
  expect(await cookingHistory.list(db)).toEqual([]);
  expect(await inventory.list(db)).toEqual(original);
  const deductions = { [a + ':count']: { amount: '0,5' }, [b + ':g']: { excluded: true } };
  const event = await cookingHistory.record(db, input, now, { ...confirmation, deductions });
  expect(await inventory.get(db, a)).toMatchObject({ quantity: 0.5 });
  expect(await inventory.get(db, b)).toMatchObject({ quantity: 150 });
  expect(await changes()).toMatchObject([{ ingredient_id: a, quantity_before: 1, quantity_after: 0.5 }]);
  await expect(cookingHistory.undo(db, event, now + 8000)).rejects.toThrow(/time/);
  await cookingHistory.remove(db, event);
  expect(await inventory.get(db, a)).toMatchObject({ quantity: 0.5 });
  expect(await changes()).toEqual([]);
  expect(await cookingHistory.undo(db, event, now + 1)).toBe(false);
});

test('unknown, missing, staple and incompatible requirements are skipped while compatible stock is reduced', async () => {
  const input = await dish(onion, rice, { name: 'salt', quantity: 1, unit: 'pinch' },
    { name: 'beans', quantity: 1, unit: 'cup' }, { name: 'oil', quantity: 1, unit: 'tbsp' });
  await inventory.saveByName(db, { name: 'onion', quantity: null, unit: null });
  await inventory.saveByName(db, { name: 'rice', quantity: 3, unit: 'cup' });
  const oil = await inventory.saveByName(db, { name: 'oil', quantity: 0.2, unit: 'L' });
  const confirmation = await prepared(input);
  const { rows } = reviewDeductions(confirmation.preview.lines);
  expect(rows.filter((row) => row.status === 'skipped').map((row) => row.reason)).toEqual(expect.arrayContaining([
    expect.stringMatching(/unknown/), expect.stringMatching(/Missing/),
    expect.stringMatching(/Pantry/), expect.stringMatching(/cannot be converted/),
  ]));
  await cookingHistory.record(db, input, now, confirmation);
  expect(await changes()).toMatchObject([{ ingredient_id: oil, used_unit: 'tbsp', stock_unit: 'L' }]);
  expect(await inventory.get(db, oil)).toMatchObject({ quantity: 0.185, unit: 'L' });
});

test('quick selections reject deductions and just recording from either source leaves stock unchanged', async () => {
  const input = await dish(onion);
  await inventory.saveByName(db, onion);
  const quick = { ...input, source: 'quick' } as const;
  const normal = await prepared(input);
  const { preview } = await prepared(quick);
  expect(preview.lines).toEqual([]);
  await expect(cookingHistory.record(db, quick, now, normal)).rejects.toThrow(/Quick Select/);
  await cookingHistory.record(db, quick, now, { preview });
  await cookingHistory.record(db, input, now, { preview: normal.preview });
  expect(await cookingHistory.list(db)).toHaveLength(2);
  expect(await changes()).toEqual([]);
  expect(await inventory.list(db)).toMatchObject([{ quantity: 2 }]);
});

test('stale previews are rejected even if the new amount would suffice', async () => {
  const input = await dish(onion);
  const id = await inventory.saveByName(db, onion);
  const confirmation = await prepared(input);
  await inventory.update(db, { ingredientId: id, quantity: 3, unit: 'count' });
  await expect(cookingHistory.record(db, input, now, confirmation)).rejects.toThrow(/changed/);
  expect(await cookingHistory.list(db)).toEqual([]);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 3 });
});

test('the same confirmation cannot record twice, including a history-only request', async () => {
  const input = await dish(onion);
  await inventory.saveByName(db, { ...onion, quantity: 5 });
  for (const deduct of [true, false]) {
    const confirmation = await prepared(input);
    const save = () => cookingHistory.record(db, input, now, deduct ? confirmation : { preview: confirmation.preview });
    const results = await Promise.allSettled([save(), save()]);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
  }
  expect(await cookingHistory.list(db)).toHaveLength(2);
  expect(await inventory.list(db)).toMatchObject([{ quantity: 3 }]);
  expect(await changes()).toHaveLength(1);
});

test('a failure after stock writes rolls back history, balances and deduction rows', async () => {
  const input = await dish(onion, rice);
  await inventory.saveByName(db, onion);
  const id = await inventory.saveByName(db, rice);
  const before = await inventory.list(db);
  const confirmation = await prepared(input);
  await db.execAsync(`CREATE TRIGGER fail_save BEFORE INSERT ON cooking_deductions
    WHEN NEW.ingredient_id = ${id} BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  await expect(cookingHistory.record(db, input, now, confirmation)).rejects.toThrow(/test failure/);
  expect(await inventory.list(db)).toEqual(before);
  expect(await cookingHistory.list(db)).toEqual([]);
  expect(await changes()).toEqual([]);
  await db.execAsync('DROP TRIGGER fail_save');
  await cookingHistory.record(db, input, now, confirmation);
  expect(await changes()).toHaveLength(2);
});

test.each(['edited', 'recreated', 'removed'])('undo conflict on %s stock leaves every row and event intact', async (kind) => {
  const input = await dish(onion, rice);
  await inventory.saveByName(db, onion);
  const id = await inventory.saveByName(db, rice);
  const event = await cookingHistory.record(db, input, now, await prepared(input));
  if (kind === 'edited') await inventory.update(db, { ingredientId: id, quantity: 500, unit: 'g' });
  else await inventory.remove(db, id);
  if (kind === 'recreated') await inventory.saveByName(db, { ...rice, quantity: 0 });
  const before = await inventory.list(db);
  await expect(cookingHistory.undo(db, event, now + 1)).rejects.toThrow(/changed/);
  expect(await inventory.list(db)).toEqual(before);
  expect(await cookingHistory.list(db)).toHaveLength(1);
  expect(await changes()).toHaveLength(2);
});
