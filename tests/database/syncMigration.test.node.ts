import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeAccountDatabase, initializeDatabase, migrations } from '@/database/migrations';
import { cookingHistory } from '@/repositories/cookingHistory';
import { inventory } from '@/repositories/inventory';
import { getTrainingDatasets } from '@/repositories/mlDatasets';
import { readPhoto } from '@/repositories/photos';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';

import { legacyEvent, legacyRecipe } from './legacyKitchen';
import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
let directory: string;
let file: string;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'recipe-v7-'));
  file = join(directory, 'recipe-getter.db');
  db = new NodeDatabase(file);
  await db.execAsync('PRAGMA foreign_keys = ON');
  for (const migrate of migrations.slice(0, 7)) await migrate(db);
  await db.execAsync('PRAGMA user_version = 7');
});
afterEach(() => {
  db.sqlite.close();
  unlinkSync(file);
  rmdirSync(directory);
});

function reopen() {
  db.sqlite.close();
  db = new NodeDatabase(file);
}

async function populated() {
  const rice = await legacyRecipe(db, 'Rice');
  const side = await legacyRecipe(db, 'Side', 'beans', 1, 'cup', 2);
  await db.execAsync(`
    INSERT INTO recipe_ingredients SELECT 1, id, NULL, 'To taste' FROM ingredients WHERE name = 'salt';
    INSERT INTO recipe_photos VALUES (1, 'web-key', '/9j/AA=='), (2, 'native-key', NULL);
    UPDATE pantry_staples SET enabled = 0 WHERE ingredient_id = 1;
    INSERT INTO inventory(ingredient_id, quantity, unit) SELECT id, 0.85, 'kg' FROM ingredients WHERE name = 'rice';
    INSERT INTO inventory(ingredient_id) SELECT id FROM ingredients WHERE name = 'beans';
    INSERT INTO inventory(ingredient_id, quantity) VALUES (1, 0);
    INSERT INTO favourite_recipes VALUES (1, 200);
    INSERT INTO recommendation_feedback VALUES ('meal:1,2', 'like', 300), ('dish:1', 'dislike', 301);
    INSERT INTO feedback_recipes VALUES ('meal:1,2', 1), ('meal:1,2', 2), ('dish:1', 1);
  `);
  await legacyEvent(db, side, 10);
  const event = await legacyEvent(db, rice, 100);
  await db.runAsync("UPDATE cooking_events SET request_id = 'prior-request' WHERE id = ?", event);
  await db.runAsync(
    `INSERT INTO cooking_deductions SELECT ?, s.ingredient_id, '150', 'g', s.unit, 1, s.quantity, s.revision
     FROM inventory s JOIN ingredients i ON i.id = s.ingredient_id WHERE i.name = 'rice'`, event,
  );
  return { rice, side, event };
}

function readKitchen() {
  return Promise.all([
    recipes.get(db, 1), recipes.get(db, 2), inventory.list(db), cookingHistory.list(db), favourites.list(db),
    feedback.list(db), getTrainingDatasets(db, 500), readPhoto(db, 1),
    db.getAllAsync('SELECT recipe_id, file_key, jpeg FROM recipe_photos'),
    db.getAllAsync('SELECT * FROM inventory'), db.getAllAsync('SELECT * FROM pantry_staples'),
    db.getAllAsync('SELECT event_id, ingredient_id, used_amount, stock_revision FROM cooking_deductions'),
    db.getAllAsync("SELECT * FROM sqlite_sequence WHERE name IN ('recipes', 'cooking_events')"),
  ]);
}

test('v7 preserves physical keys, snapshots, photo bytes, flexible lines, ML inputs and undo evidence', async () => {
  const { event } = await populated();
  const before = await readKitchen();
  reopen();
  await expect(initializeAccountDatabase(db, { projectId: 'a', ownerId: 'b' })).rejects.toThrow(/guest/);
  await initializeDatabase(db);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await readKitchen()).toEqual(before);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
  expect(await db.getFirstAsync('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' });
  expect(await db.getAllAsync('SELECT * FROM sync_outbox')).toEqual([]);
  expect(await db.getAllAsync('SELECT * FROM sync_photo_transfers')).toEqual([]);
  expect(await db.getAllAsync('SELECT request_id FROM cooking_events ORDER BY id')).toEqual([
    { request_id: expect.stringMatching(uuidPattern) }, { request_id: 'prior-request' },
  ]);
  const identities = () => db.getAllAsync<{ sync_id: string }>(`
    SELECT sync_id FROM categories UNION ALL SELECT sync_id FROM ingredients
    UNION ALL SELECT sync_id FROM recipes UNION ALL SELECT sync_id FROM cooking_events
    UNION ALL SELECT sync_id FROM recipe_photos UNION ALL SELECT operation_id FROM cooking_requests
  `);
  const ids = await identities();
  expect(ids.every(row => uuidPattern.test(row.sync_id))).toBe(true);
  expect(new Set(ids.map(row => row.sync_id)).size).toBe(ids.length);
  const state = await db.getAllAsync('SELECT * FROM sync_entity_state');
  expect(state).toHaveLength(3 + 9 + 2 + 2 + 2 + 3 + 7 + 1 + 2);
  expect(await db.getFirstAsync(`
    SELECT count(*) AS n FROM cooking_event_recipes d JOIN recipes r ON d.recipe_sync_id = r.sync_id
    JOIN categories c ON d.category_sync_id = c.sync_id WHERE d.recipe_id = r.id AND d.category_id = c.id
  `)).toEqual({ n: 2 });
  expect(await db.getFirstAsync(`
    SELECT i.name FROM cooking_deductions d JOIN ingredients i ON i.sync_id = d.ingredient_sync_id
  `)).toEqual({ name: 'rice' });
  reopen();
  await initializeDatabase(db);
  expect(await identities()).toEqual(ids);
  expect(await db.getAllAsync('SELECT * FROM sync_entity_state')).toEqual(state);
  await expect(db.runAsync("UPDATE recipes SET sync_id = NULL")).rejects.toThrow(/immutable/i);
  await expect(db.runAsync("INSERT INTO ingredients(name) VALUES ('no identity')")).rejects.toThrow(/missing/i);
  expect(await cookingHistory.undo(db, event, 101)).toBe(true);
  expect(await inventory.list(db)).toContainEqual(expect.objectContaining({ quantity: 1, unit: 'kg' }));
});

test('deleted dishes retain a shared historical UUID and reused category and ingredient numbers never imply identity', async () => {
  await db.execAsync("INSERT INTO categories(name) VALUES ('Sides')");
  const id = await legacyRecipe(db, 'Retired', 'peppercorns', 1, 'g', 4);
  await legacyEvent(db, id, 1);
  await legacyEvent(db, id, 2);
  await db.execAsync(`
    INSERT INTO cooking_deductions VALUES (1, 8, '1', 'g', 'g', 3, 2, 'old revision');
    DELETE FROM recipes WHERE id = 1;
    UPDATE sqlite_sequence SET seq = 0 WHERE name = 'recipes';
    DELETE FROM categories WHERE id = 4;
    DELETE FROM ingredients WHERE id = 8;
    INSERT INTO categories(name) VALUES ('Sides');
    INSERT INTO ingredients(name) VALUES ('peppercorns');
    INSERT INTO inventory(ingredient_id, quantity, unit) VALUES (8, 2, 'g');
  `);
  await initializeDatabase(db);
  const rows = await db.getAllAsync<{ recipe: string; category: string; current: string }>(
    `SELECT d.recipe_sync_id AS recipe, d.category_sync_id AS category, c.sync_id AS current
     FROM cooking_event_recipes d JOIN categories c ON c.id = d.category_id`,
  );
  expect(rows).toHaveLength(2);
  expect(rows[0].recipe).toMatch(uuidPattern);
  expect(rows[0].recipe).toBe(rows[1].recipe);
  for (const row of rows) {
    expect(row.category).toMatch(uuidPattern);
    expect(row.category).not.toBe(row.current);
  }
  expect(await db.getFirstAsync(`
    SELECT i.id FROM cooking_deductions d JOIN ingredients i ON i.sync_id = d.ingredient_sync_id
  `)).toBeNull();
  const replacement = await recipes.create(db, { name: 'New', categoryId: 4,
    ingredients: [{ ingredientId: 8, quantity: 1, unit: 'g' }] });
  expect(replacement).toBeGreaterThan(id);
  expect(await db.getFirstAsync('SELECT id FROM recipes WHERE sync_id = ?', rows[0].recipe)).toBeNull();
  await expect(cookingHistory.undo(db, 1, 3)).rejects.toThrow(/changed/);
});

test('a late migration failure restores the complete original file and allows a clean retry', async () => {
  await populated();
  const before = await readKitchen();
  await db.execAsync('CREATE TABLE sync_feedback_keys(preserve TEXT)');
  const schema = await db.getAllAsync('SELECT * FROM sqlite_schema');
  await expect(initializeDatabase(db)).rejects.toThrow(/already exists/);
  expect(db.sqlite.isTransaction).toBe(false);
  reopen();
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 7 });
  expect(await db.getAllAsync('SELECT * FROM sqlite_schema')).toEqual(schema);
  expect(await readKitchen()).toEqual(before);
  expect(await db.getFirstAsync('SELECT request_id FROM cooking_events WHERE id = 1')).toEqual({ request_id: null });
  await db.execAsync('DROP TABLE sync_feedback_keys');
  await initializeDatabase(db);
  expect(await readKitchen()).toEqual(before);
});
