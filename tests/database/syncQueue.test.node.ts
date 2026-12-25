import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeAccountDatabase, initializeDatabase } from '@/database/migrations';
import { accountTransaction } from '@/database/syncProfile';
import { seedDemo } from '@/demo/kitchen';
import { categories } from '@/repositories/categories';
import { cookingHistory } from '@/repositories/cookingHistory';
import { previewCooking } from '@/repositories/deductions';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { getTrainingDatasets } from '@/repositories/mlDatasets';
import { pantryStaples } from '@/repositories/pantryStaples';
import { readPhoto } from '@/repositories/photos';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';
import { acknowledge, claimNext, scheduleRetry } from '@/repositories/syncQueue';

import { NodeDatabase } from './nodeDatabase';

const owner = { projectId: 'project-one', ownerId: 'account-one' };
const other = { ...owner, ownerId: 'account-two' };
const onion = { name: 'onion', quantity: 2, unit: 'count' } as const;
const recipe = { name: 'Soup', categoryId: 1, ingredients: [onion] };
const dish = { kind: 'dish', source: 'recipe', surprise: false, categoryFiltered: false, recipeIds: [1] } as const;

let db: NodeDatabase;
let folder: string;
let path: string;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'recipe-sync-'));
  path = join(folder, 'account.db');
  db = new NodeDatabase(path);
  await initializeAccountDatabase(db, owner);
});

afterEach(() => {
  db.sqlite.close();
  unlinkSync(path);
  rmdirSync(folder);
});

async function reopen() {
  db.sqlite.close();
  db = new NodeDatabase(path);
  await initializeAccountDatabase(db, owner);
}

const commands = () => db.getAllAsync<{
  sequence: number; command: string; operation_id: string; payload: string; hold_until: number;
}>('SELECT * FROM sync_outbox ORDER BY sequence');

const state = () => db.getAllAsync('SELECT * FROM sync_entity_state ORDER BY kind, entity_key');
const training = () => db.getFirstAsync('SELECT training_generation FROM sync_profile');
const keys = () => db.getAllAsync('SELECT * FROM sync_outbox_keys ORDER BY sequence, kind, entity_key');

async function claim(now: number) {
  const row = await claimNext(db, owner, now);
  if (!row) throw new Error('Expected a ready operation.');
  return row;
}

async function drain(now: number) {
  let row;
  while ((row = await claimNext(db, owner, now))) {
    const receipts = row.keys.filter(k => k.action !== 'reference')
      .map(k => ({ ...k, version: k.expectedVersion + 1 }));
    expect(await acknowledge(db, owner, row, receipts)).toBe(true);
  }
}

test('ordered commands, dependency versions and retries survive crashes without echoing acknowledgements', async () => {
  const id = await categories.create(db, 'Sides');
  await categories.rename(db, id, 'Desserts');
  await categories.rename(db, id, '  Desserts  ');
  const before = await commands();
  expect(before.map(c => c.command)).toEqual(['category.create', 'category.update']);
  expect(JSON.parse(before[0].payload).value.name).toBe('Sides');
  expect(JSON.parse(before[1].payload).value.name).toBe('Desserts');
  expect(await keys()).toMatchObject([
    { generation: 1, predecessor: null }, { generation: 2, predecessor: before[0].operation_id },
  ]);
  await expect(db.runAsync("UPDATE sync_outbox SET payload = '{}'")).rejects.toThrow(/immutable/i);
  await expect(db.runAsync(`
    INSERT INTO sync_outbox(profile_id, operation_id, command, payload, created_at)
    SELECT profile_id, operation_id, command, payload, created_at FROM sync_outbox WHERE sequence = 1
  `)).rejects.toThrow(/unique/i);
  await reopen();
  expect(await commands()).toEqual(before);
  const first = await claim(100);
  expect(first.operationId).not.toBe(first.keys[0].key);
  expect(await claimNext(db, owner, 101)).toBeNull();
  await expect(scheduleRetry(db, owner, first, -1, 'error')).rejects.toThrow(/time/);
  await expect(scheduleRetry(db, owner, first, 200, 'contains private data')).rejects.toThrow(/code/);
  expect(await scheduleRetry(db, owner, first, 200, 'timeout')).toBe(true);
  expect(await scheduleRetry(db, owner, first, 300, 'timeout')).toBe(false);
  await reopen();
  expect((await commands())[0]).toMatchObject({ attempts: 1, last_error_code: 'timeout', next_attempt_at: 200 });
  expect(await claimNext(db, owner, 199)).toBeNull();
  expect(await claim(200)).toEqual({ ...first, attempts: 2 });
  await reopen();
  expect(await claimNext(db, owner, 60199)).toBeNull();
  const recovered = await claim(60200);
  expect(recovered).toEqual({ ...first, attempts: 3 });
  const receipt = [{ ...first.keys[0], version: 12 }];
  expect(await acknowledge(db, owner, first, receipt)).toBe(false);
  await expect(acknowledge(db, owner, recovered, [])).rejects.toThrow(/incomplete/i);
  expect(await acknowledge(db, owner, recovered, receipt)).toBe(true);
  expect(await acknowledge(db, owner, recovered, receipt)).toBe(false);
  const later = await claim(60201);
  expect(later.keys).toMatchObject([{ generation: 2, expectedVersion: 12 }]);
  expect(await acknowledge(db, owner, later, [{ ...later.keys[0], version: 13 }])).toBe(true);
  expect(await commands()).toEqual([]);
  expect(await keys()).toEqual([]);
  expect(await db.getFirstAsync('SELECT server_cursor FROM sync_profile')).toEqual({ server_cursor: 0 });
  expect(await categories.get(db, id)).toMatchObject({ name: 'Desserts' });
});

test('owner, project, profile and preview boundaries reject mismatches, including stale worker replies', async () => {
  await recipes.create(db, recipe);
  const current = await claim(1);
  const preview = await previewCooking(db, dish);
  const second = new NodeDatabase();
  try {
    await initializeAccountDatabase(second, other);
    await recipes.create(second, recipe);
    await expect(cookingHistory.record(second, dish, 1, { preview })).rejects.toThrow(/kitchen/);
    expect(await cookingHistory.list(second)).toEqual([]);
    expect((await claimNext(second, other, 1))?.operationId).not.toBe(current.operationId);
    await expect(initializeDatabase(db)).rejects.toThrow(/profile/);
    for (const wrong of [other, { ...owner, projectId: 'other' }]) {
      await expect(initializeAccountDatabase(db, wrong)).rejects.toThrow(/profile/);
      await expect(claimNext(db, wrong)).rejects.toThrow(/profile/);
      await expect(acknowledge(db, wrong, current, [])).rejects.toThrow(/profile/);
      await expect(scheduleRetry(db, wrong, current, 2, 'timeout')).rejects.toThrow(/profile/);
    }
    await expect(db.runAsync("UPDATE sync_profile SET owner_id = 'other'")).rejects.toThrow(/immutable/i);
    await expect(initializeAccountDatabase(db, { ...owner, projectId: ' ' })).rejects.toThrow(/invalid/i);
    expect((await commands())[0]).toMatchObject({ operation_id: current.operationId, attempts: 1 });
  } finally {
    second.sqlite.close();
  }
});

test('guest data and temporary demo edits cannot become account work', async () => {
  const guest = new NodeDatabase();
  const demo = Object.assign(new NodeDatabase(), { databasePath: ':memory:' });
  try {
    await initializeDatabase(guest);
    await seedDemo(demo);
    for (const local of [guest, demo]) {
      const id = await recipes.create(local, recipe, '/9j/AA==');
      await inventory.saveByName(local, { ...onion, name: 'red onion' });
      await favourites.set(local, id, true);
      await cookingHistory.record(local, { ...dish, recipeIds: [id] });
      await recipes.remove(local, id);
      expect(await local.getAllAsync('SELECT * FROM sync_outbox')).toEqual([]);
      expect(await local.getAllAsync('SELECT * FROM sync_photo_transfers')).toEqual([]);
      await expect(initializeAccountDatabase(local, owner)).rejects.toThrow();
      await expect(claimNext(local, owner)).rejects.toThrow(/profile/);
      await expect(local.runAsync(`
        INSERT INTO sync_outbox(profile_id, operation_id, command, payload, created_at)
        SELECT id, 'forced', 'fake', '{}', 0 FROM sync_profile
      `)).rejects.toThrow(/account/i);
    }
    expect(await guest.getFirstAsync("SELECT deleted FROM sync_entity_state WHERE kind = 'recipe'")).toEqual({ deleted: 1 });
    expect(await demo.getAllAsync('SELECT * FROM sync_entity_state WHERE generation > 0')).toEqual([]);
    expect(await recipes.list(db)).toEqual([]);
    expect(await commands()).toEqual([]);
  } finally {
    guest.sqlite.close();
    demo.sqlite.close();
  }
});

test('stock moves are atomic, zero and unknown stay distinct, disabled preferences survive', async () => {
  const a = await inventory.saveByName(db, { ...onion, quantity: null, unit: null });
  await pantryStaples.addByName(db, 'onion');
  await pantryStaples.update(db, { ingredientId: a, enabled: false });
  const b = await inventory.saveByName(db, { name: 'garlic', quantity: 0, unit: 'g' }, a);
  await inventory.update(db, { ingredientId: b, quantity: 0, unit: 'g' });
  expect((await commands()).map(c => c.command)).toEqual([
    'ingredient.create', 'stock.create', 'staple.create', 'staple.update', 'ingredient.create', 'stock.move',
  ]);
  expect(JSON.parse((await commands())[1].payload).value).toEqual({ quantity: null, unit: null });
  expect(JSON.parse((await commands())[5].payload).value).toEqual({ quantity: '0', unit: 'g' });
  expect(await db.getAllAsync(`
    SELECT i.name, k.action, s.deleted FROM sync_outbox_keys k
    JOIN sync_entity_state s USING(kind, entity_key) JOIN ingredients i ON i.sync_id = k.entity_key
    WHERE k.sequence = 6 AND k.kind = 'stock' ORDER BY i.name
  `)).toEqual([{ name: 'garlic', action: 'create', deleted: 0 }, { name: 'onion', action: 'delete', deleted: 1 }]);
  await inventory.create(db, { ingredientId: a, quantity: 1, unit: 'count' });
  await pantryStaples.remove(db, a);
  await inventory.remove(db, b);
  await ingredients.remove(db, b);
  const reused = await ingredients.create(db, 'scallion');
  expect(reused).toBe(b);
  expect(await db.getFirstAsync(`
    SELECT count(*) AS n FROM sync_entity_state WHERE kind = 'ingredient' AND deleted = 1
  `)).toEqual({ n: 1 });
  expect(await training()).toEqual({ training_generation: 0 });
  await drain(500);
  expect(await commands()).toEqual([]);
});

test('recipe aggregate and cascades retain distinct meal identities, pinned photos and no derived ML data', async () => {
  const a = await recipes.create(db, recipe, '/9j/AA==');
  const b = await recipes.create(db, { ...recipe, categoryId: 2 });
  const meal = { kind: 'meal', recipeIds: [b, a] } as const;
  await favourites.set(db, a, true, 1);
  await favourites.set(db, a, true, 2);
  await feedback.set(db, meal, 'like', 2);
  await feedback.set(db, { ...meal, recipeIds: [a, b] }, 'like', 3);
  await feedback.set(db, { kind: 'meal', recipeIds: [a] }, 'like', 4);
  await feedback.set(db, dish, 'dislike', 5);
  await recipes.update(db, a, recipe);
  await recipes.update(db, a, recipe, '/9j/BB==');
  const before = await commands();
  expect(before.map(c => c.command)).toEqual([
    'ingredient.create', 'recipe.create', 'recipe.create', 'favourite.create', 'feedback.create',
    'feedback.create', 'feedback.create', 'recipe.update',
  ]);
  const ids = before.slice(1, 3).map(c => JSON.parse(c.payload).key);
  const value = JSON.parse(before[1].payload).value;
  expect(value.ingredients).toEqual([{ ingredientId: JSON.parse(before[0].payload).key, quantity: '2', unit: 'count' }]);
  expect(value.photoId).not.toBe(JSON.parse(before[7].payload).value.photoId);
  expect(JSON.parse(before[4].payload).key).toEqual('meal:' + [...ids].sort().join(','));
  expect(JSON.parse(before[5].payload).key).toBe('meal:' + ids[0]);
  expect(JSON.parse(before[6].payload).key).toBe('dish:' + ids[0]);
  expect(await training()).toEqual({ training_generation: 3 });
  await getTrainingDatasets(db, 10);
  expect(await commands()).toEqual(before);
  await recipes.remove(db, a);
  await recipes.remove(db, a);
  expect(await feedback.list(db)).toEqual([]);
  expect(await readPhoto(db, a)).toBeNull();
  expect(await training()).toEqual({ training_generation: 4 });
  expect(await db.getAllAsync(`
    SELECT kind, count(*) AS n FROM sync_entity_state WHERE deleted = 1 GROUP BY kind ORDER BY kind
  `)).toEqual([{ kind: 'favourite', n: 1 }, { kind: 'feedback', n: 3 }, { kind: 'photo', n: 2 }, { kind: 'recipe', n: 1 }]);
  const all = await commands();
  expect(all).toHaveLength(9);
  expect(all[8].command).toBe('recipe.delete');
  expect(JSON.stringify(all)).not.toMatch(/\/9j\/|file_key|jpeg|features|weights|prediction/);
  expect(await db.getAllAsync('SELECT jpeg FROM sync_photo_transfers ORDER BY jpeg')).toEqual([
    { jpeg: '/9j/AA==' }, { jpeg: '/9j/BB==' },
  ]);
  await drain(10);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('queue or key failure rolls back implicitly created ingredients, photo pins, stock, history and request IDs', async () => {
  const before = await state();
  await db.execAsync(`
    CREATE TRIGGER reject_recipe BEFORE INSERT ON sync_outbox WHEN NEW.command = 'recipe.create'
    BEGIN SELECT RAISE(ABORT, 'queue full'); END;
  `);
  await expect(recipes.create(db, recipe, '/9j/AA==')).rejects.toThrow(/queue full/);
  expect(await commands()).toEqual([]);
  expect(await state()).toEqual(before);
  expect(await ingredients.findByName(db, 'onion')).toBeNull();
  expect(await db.getAllAsync('SELECT * FROM sync_photo_transfers')).toEqual([]);
  await db.execAsync('DROP TRIGGER reject_recipe');
  await recipes.create(db, recipe);
  const id = await inventory.saveByName(db, onion);
  const preview = await previewCooking(db, dish);
  const snapshot = () => Promise.all([commands(), keys(), state(), training(), db.getAllAsync('SELECT * FROM inventory')]);
  const initial = await snapshot();
  await db.execAsync(`
    CREATE TRIGGER reject_key BEFORE INSERT ON sync_outbox_keys WHEN NEW.kind = 'stock'
    BEGIN SELECT RAISE(ABORT, 'key failure'); END;
  `);
  await expect(inventory.adjust(db, id, 1)).rejects.toThrow(/key failure/);
  await expect(cookingHistory.record(db, dish, 1, { preview, deductions: {} })).rejects.toThrow(/key failure/);
  expect(await snapshot()).toEqual(initial);
  expect(await cookingHistory.list(db)).toEqual([]);
  expect(await db.getAllAsync('SELECT * FROM cooking_requests')).toEqual([]);
  await db.execAsync('DROP TRIGGER reject_key');
  await cookingHistory.record(db, dish, 1, { preview, deductions: {} });
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 0 });
});

test('direct incoming writes have no enqueue trigger, subsequent user edits still queue', async () => {
  await accountTransaction(db, owner, async () => {
    await db.runAsync('UPDATE pantry_staples SET enabled = 0 WHERE ingredient_id = 1');
    await db.runAsync(`UPDATE sync_entity_state SET server_version = 9 WHERE kind = 'staple'
      AND entity_key = (SELECT sync_id FROM ingredients WHERE id = 1)`);
  });
  expect(await commands()).toEqual([]);
  await pantryStaples.update(db, { ingredientId: 1, enabled: true });
  expect(await keys()).toContainEqual(expect.objectContaining({ kind: 'staple', expected_version: 9 }));
});

test('undo across reopen cancels one held command and restores stock without creating a second stock edit', async () => {
  await recipes.create(db, recipe);
  const id = await inventory.saveByName(db, { ...onion, quantity: 5 });
  await drain(1);
  const confirmation = { preview: await previewCooking(db, dish), deductions: { [id + ':count']: { amount: '1/2' } } };
  const event = await cookingHistory.record(db, dish, 100, confirmation);
  const [cook] = await commands();
  expect(cook).toMatchObject({ command: 'cook', hold_until: 8100, request_id: confirmation.preview.requestId });
  expect(await commands()).toHaveLength(1);
  const payload = JSON.parse(cook.payload);
  expect(payload.deductions).toEqual([{ ingredientId: expect.any(String), unit: 'count', stockUnit: 'count',
    before: '5', after: '4.5', amount: '0.5' }]);
  expect(payload.dishes).toMatchObject([{ name: 'Soup', recipeId: expect.any(String), categoryId: expect.any(String) }]);
  expect(new Set([cook.operation_id, payload.eventId, payload.requestId]).size).toBe(3);
  expect(await keys()).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'recipe', expected_version: 1 }),
    expect.objectContaining({ kind: 'stock', expected_version: 1 }),
  ]));
  await reopen();
  expect(await claimNext(db, owner, 8099)).toBeNull();
  await db.execAsync(`CREATE TRIGGER reject_cancel BEFORE DELETE ON sync_outbox
    BEGIN SELECT RAISE(ABORT, 'cannot cancel'); END`);
  await expect(cookingHistory.undo(db, event, 8099)).rejects.toThrow(/cannot cancel/);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 4.5 });
  expect(await commands()).toEqual([cook]);
  await db.execAsync('DROP TRIGGER reject_cancel');
  expect(await cookingHistory.undo(db, event, 8099)).toBe(true);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 5 });
  expect(await commands()).toEqual([]);
  expect(await keys()).toEqual([]);
  expect(await training()).toEqual({ training_generation: 2 });
  await expect(cookingHistory.record(db, dish, 100, confirmation)).rejects.toThrow(/unique/i);
});

test('release is irreversible, history deletion never restores stock and the request cannot be replayed', async () => {
  await recipes.create(db, recipe);
  const id = await inventory.saveByName(db, { ...onion, quantity: 6 });
  await drain(1);
  const confirmation = { preview: await previewCooking(db, dish), deductions: {} };
  const event = await cookingHistory.record(db, dish, 100, confirmation);
  const attempt = await claim(8100);
  await expect(cookingHistory.undo(db, event, 8099)).rejects.toThrow(/time/);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 4 });
  await cookingHistory.remove(db, event);
  expect((await commands()).map(c => c.command)).toEqual(['cook', 'event.delete']);
  await reopen();
  const fresh = await previewCooking(db, dish);
  fresh.requestId = confirmation.preview.requestId;
  await expect(cookingHistory.record(db, dish, 200, { preview: fresh, deductions: {} })).rejects.toThrow(/unique/i);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 4 });
  expect((await claim(68100)).operationId).toBe(attempt.operationId);
  expect(await cookingHistory.list(db)).toEqual([]);
});

test('stock edits wait behind a held cook and Quick Select carries no inventory instructions', async () => {
  await recipes.create(db, recipe);
  const id = await inventory.saveByName(db, onion);
  await drain(1);
  await cookingHistory.record(db, dish, 10, { preview: await previewCooking(db, dish), deductions: {} });
  await inventory.adjust(db, id, 1);
  await cookingHistory.record(db, { ...dish, source: 'quick' }, 20);
  const rows = await commands();
  expect(rows.map(c => c.command)).toEqual(['cook', 'stock.update', 'cook']);
  expect(await keys()).toContainEqual(expect.objectContaining({
    sequence: rows[1].sequence, kind: 'stock', predecessor: rows[0].operation_id,
  }));
  expect(await claimNext(db, owner, 8009)).toBeNull();
  expect(JSON.parse(rows[2].payload)).toMatchObject({ source: 'quick', deductions: [] });
  await drain(8020);
  expect(await commands()).toEqual([]);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 1 });
});
