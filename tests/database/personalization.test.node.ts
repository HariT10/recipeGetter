import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeDatabase, migrations } from '@/database/migrations';
import type { CookingInput } from '@/domain/personalization';
import { categories } from '@/repositories/categories';
import { cookingHistory } from '@/repositories/cookingHistory';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';
import { getTrainingData } from '@/repositories/trainingData';

import { legacyRecipe } from './legacyKitchen';
import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;
const day = 86_400_000;
const dish = (id: number): CookingInput => ({
  kind: 'dish', recipeIds: [id], source: 'recipe', surprise: false, categoryFiltered: false,
});
const meal = (...ids: number[]): CookingInput => ({
  kind: 'meal', recipeIds: ids, source: 'quick', surprise: true, categoryFiltered: true,
});

function save(name: string, categoryId: number) {
  return recipes.create(db, {
    name, categoryId, instructions: 'Steam until tender.',
    ingredients: [{ name: 'rice', quantity: 150, unit: 'g' }],
  });
}

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
});
afterEach(() => db.sqlite.close());

async function previousVersion() {
  db.sqlite.close();
  db = new NodeDatabase();
  await db.execAsync('PRAGMA foreign_keys = ON');
  await migrations[0](db);
  await migrations[1](db);
  await db.execAsync('PRAGMA user_version = 2');
}

test('a populated version 2 upgrades once with recipe IDs, lines, categories, stock and preferences intact', async () => {
  await previousVersion();
  const side = (await db.runAsync("INSERT INTO categories(name) VALUES ('Side')")).lastInsertRowId;
  const id = await legacyRecipe(db, 'Pilaf', 'rice', 150, 'g', side);
  await legacyRecipe(db, 'Herb rice');
  await db.execAsync(`
    INSERT INTO inventory SELECT id, 0.5, 'kg' FROM ingredients WHERE name = 'rice';
    INSERT INTO ingredients(name) VALUES ('ginger');
    INSERT INTO pantry_staples SELECT id, 0 FROM ingredients WHERE name = 'ginger';
  `);
  const read = () => Promise.all([
    recipes.get(db, id), recipes.listForRecommendations(db), categories.list(db),
    ingredients.list(db), inventory.list(db), pantryStaples.list(db),
  ]);
  const before = await read();
  await initializeDatabase(db);
  await cookingHistory.record(db, dish(id));
  await initializeDatabase(db);
  expect(await read()).toEqual(before);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: migrations.length });
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
  expect(await cookingHistory.list(db)).toHaveLength(1);
});

test('a failed migration restores the previous schema, lines, data and version', async () => {
  await previousVersion();
  const id = await legacyRecipe(db, 'Pilaf');
  const original = await recipes.get(db, id);
  await db.execAsync('CREATE TABLE feedback_recipes (preserved INTEGER)');
  await expect(initializeDatabase(db)).rejects.toThrow(/already exists/i);
  expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 2 });
  expect(await recipes.get(db, id)).toEqual(original);
  expect(await db.getFirstAsync("SELECT name FROM sqlite_schema WHERE name='cooking_events'")).toBeNull();
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('a single meal event keeps the original recipe and category snapshots after edits and deletion', async () => {
  const side = await categories.create(db, 'Side');
  const a = await save('Pilaf', 1);
  const b = await save('Beans', side);
  await inventory.saveByName(db, { name: 'rice', quantity: 200, unit: 'g' });
  const before = await inventory.list(db);
  const eventId = await cookingHistory.record(db, meal(a, b), 1234);
  await recipes.update(db, a, {
    name: 'Changed', categoryId: 2, ingredients: [{ name: 'ginger', quantity: 1, unit: 'count' }],
  });
  await categories.rename(db, side, 'Old sides');
  await recipes.remove(db, b);
  await categories.remove(db, side);
  const replacement = await save('New recipe', 1);
  expect(replacement).toBeGreaterThan(b);
  expect(await cookingHistory.list(db)).toEqual([{
    id: eventId, cookedAt: 1234, kind: 'meal', surprise: true, source: 'quick', categoryFiltered: true,
    dishes: [
      { recipeId: a, name: 'Pilaf', categoryId: 1, categoryName: 'Base' },
      { recipeId: b, name: 'Beans', categoryId: side, categoryName: 'Side' },
    ],
  }]);
  const stats = await getTrainingData(db);
  expect(stats.recipes).toContainEqual(expect.objectContaining({ recipeId: replacement, timesCooked: 0 }));
  expect(stats.recipes).toContainEqual(expect.objectContaining({ recipeId: b, timesCooked: 1, isSaved: false }));
  expect(await inventory.list(db)).toEqual(before);
  expect(await cookingHistory.remove(db, eventId)).toBe(true);
  expect(await cookingHistory.remove(db, eventId)).toBe(false);
  expect(await db.getAllAsync('SELECT * FROM cooking_event_recipes')).toEqual([]);
  expect(await recipes.get(db, a)).toBeTruthy();
  expect(await inventory.list(db)).toEqual(before);
});

test('missing or repeated dishes and duplicate meal categories roll back the complete operation', async () => {
  const a = await save('Rice', 1);
  const b = await save('Pasta', 1);
  for (const input of [meal(a, 999), meal(a, a), meal(a, b), meal(), { ...dish(a), recipeIds: [a, b] }]) {
    await expect(cookingHistory.record(db, input)).rejects.toThrow();
  }
  await expect(cookingHistory.record(db, dish(a), -1)).rejects.toThrow();
  await expect(feedback.set(db, meal(a, 999), 'like')).rejects.toThrow(/foreign key/i);
  await expect(favourites.set(db, 999, true)).rejects.toThrow(/foreign key/i);
  for (const table of ['cooking_events', 'cooking_event_recipes', 'recommendation_feedback', 'feedback_recipes']) {
    expect(await db.getAllAsync(`SELECT * FROM ${table}`)).toEqual([]);
  }
  expect(db.sqlite.isTransaction).toBe(false);
});

test('duplicate favourite and rating requests are idempotent and meal ratings are independent', async () => {
  const a = await save('Rice', 1);
  const b = await save('Beans', 2);
  await Promise.all([favourites.set(db, a, true, 10), favourites.set(db, a, true, 20)]);
  expect(await favourites.list(db)).toEqual([{ recipeId: a, createdAt: 10 }]);
  await Promise.all([feedback.set(db, meal(a, b), 'like', 1), feedback.set(db, meal(b, a), 'like', 2)]);
  expect(await feedback.list(db)).toEqual([{ kind: 'meal', recipeIds: [a, b], rating: 'like', updatedAt: 1 }]);
  await feedback.set(db, meal(b, a), 'dislike', 3);
  await feedback.set(db, dish(a), 'like', 4);
  await feedback.set(db, meal(a), 'dislike', 5);
  const data = await getTrainingData(db);
  expect(data.mealFeedback).toHaveLength(2);
  expect(data.positiveFeedback).toHaveLength(1);
  expect(data.negativeFeedback).toHaveLength(2);
  expect(data.recipes[0]).toMatchObject({ recipeId: a, favourite: true, rating: 'like' });
  expect(data.recipes[1]).toMatchObject({ recipeId: b, favourite: false, rating: null });
  await favourites.set(db, a, false);
  await feedback.set(db, meal(a, b), null);
  await feedback.set(db, dish(a), null);
  const remaining = await getTrainingData(db);
  expect(remaining.positiveFeedback).toEqual([]);
  expect(remaining.recipes[0]).toMatchObject({ favourite: false, rating: null });
  expect(remaining.mealFeedback).toHaveLength(1);
  expect(await db.getAllAsync('SELECT * FROM feedback_recipes')).toHaveLength(1);
});

test('deleting a recipe clears its entire rated combination without affecting another recipe', async () => {
  const a = await save('Rice', 1);
  const b = await save('Beans', 2);
  await feedback.set(db, meal(a, b), 'like');
  await feedback.set(db, dish(b), 'dislike');
  await feedback.set(db, dish(a), 'like');
  await favourites.set(db, b, true);
  await recipes.remove(db, b);
  expect(await favourites.list(db)).toEqual([]);
  expect(await feedback.list(db)).toEqual([expect.objectContaining({ recipeIds: [a], kind: 'dish', rating: 'like' })]);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('empty and cold kitchens have no implicit dislikes, no cooking and null recency', async () => {
  expect(await getTrainingData(db)).toEqual({
    recipes: [], pairs: [], meals: [], mealFeedback: [], positiveFeedback: [], negativeFeedback: [],
  });
  const id = await save('Rice', 1);
  expect((await getTrainingData(db)).recipes).toEqual([{
    recipeId: id, isSaved: true, timesCooked: 0, lastCookedAt: null, daysSinceLastCooked: null,
    favourite: false, rating: null,
  }]);
});

test('frequency, elapsed days, pairs and exact combinations are recomputed after history removal', async () => {
  const a = await save('Rice', 1);
  const b = await save('Beans', 2);
  const c = await save('Carrots', 3);
  await cookingHistory.record(db, dish(a), 0);
  await cookingHistory.record(db, meal(b, a), day);
  await cookingHistory.record(db, meal(a, b), day);
  const last = await cookingHistory.record(db, meal(c, b, a), 2 * day + 1);
  const data = await getTrainingData(db, 3 * day);
  expect(data.recipes.map((row) => [row.timesCooked, row.daysSinceLastCooked])).toEqual([[4, 0], [3, 0], [1, 0]]);
  expect(data.pairs).toEqual([
    { firstId: a, secondId: b, timesTogether: 3 }, { firstId: a, secondId: c, timesTogether: 1 },
    { firstId: b, secondId: c, timesTogether: 1 },
  ]);
  expect(data.meals).toHaveLength(2);
  await cookingHistory.remove(db, last);
  const updated = await getTrainingData(db, 3 * day);
  expect(updated.recipes.map((row) => [row.timesCooked, row.daysSinceLastCooked])).toEqual([[3, 2], [2, 2], [0, null]]);
  expect(updated.pairs).toEqual([{ firstId: a, secondId: b, timesTogether: 2 }]);
  expect(updated.meals).toEqual([{ recipeIds: [a, b], timesCooked: 2, lastCookedAt: day }]);
});

test('preferences, ratings and cooking events persist across a real file reopen', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'personalization-'));
  const path = join(folder, 'data.db');
  let file = new NodeDatabase(path);
  try {
    await initializeDatabase(file);
    const id = await recipes.create(file, {
      name: 'Rice', categoryId: 1, ingredients: [{ name: 'rice', quantity: 1, unit: 'kg' }],
    });
    await cookingHistory.record(file, dish(id), 1);
    await feedback.set(file, dish(id), 'like', 2);
    await favourites.set(file, id, true, 3);
    file.sqlite.close();
    file = new NodeDatabase(path);
    await initializeDatabase(file);
    expect((await getTrainingData(file, day)).recipes[0]).toMatchObject({
      timesCooked: 1, favourite: true, rating: 'like', lastCookedAt: 1,
    });
  } finally {
    file.sqlite.close();
    unlinkSync(path);
    rmdirSync(folder);
  }
});
