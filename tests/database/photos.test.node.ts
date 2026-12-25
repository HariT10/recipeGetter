import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeAccountDatabase, initializeDatabase, migrations } from '@/database/migrations';
import { inventory } from '@/repositories/inventory';
import { jpegUri, readPhoto } from '@/repositories/photos';
import { recipes } from '@/repositories/recipes';
import { photoFiles } from '@/utils/photoFiles';

import { legacyRecipe } from './legacyKitchen';
import { NodeDatabase } from './nodeDatabase';

const dish = { name: 'Rice', categoryId: 1, ingredients: [{ name: 'rice', quantity: 1, unit: 'cup' as const }] };
const jpeg = '/9j/AA==';
let db: NodeDatabase;
beforeEach(() => { db = new NodeDatabase(); });
afterEach(() => {
  jest.restoreAllMocks();
  db.sqlite.close();
});

test('version 6 preserves a populated version 5 kitchen and photos survive reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'photos-'));
  const path = join(dir, 'kitchen.db');
  db.sqlite.close();
  db = new NodeDatabase(path);
  try {
    for (const migrate of migrations.slice(0, 5)) await migrate(db);
    await db.execAsync('PRAGMA user_version = 5');
    const id = await legacyRecipe(db, dish.name, 'rice', 1, 'cup');
    const before = await recipes.listForRecommendations(db);
    await initializeDatabase(db);
    expect(await recipes.listForRecommendations(db)).toEqual(before);
    expect(await readPhoto(db, id)).toBeNull();
    await recipes.update(db, id, dish, jpeg);
    db.sqlite.close();
    db = new NodeDatabase(path);
    await initializeDatabase(db);
    await recipes.update(db, id, dish);
    expect(await readPhoto(db, id)).toBe(jpegUri(jpeg));
    await recipes.update(db, id, dish, null);
    expect(await readPhoto(db, id)).toBeNull();
  } finally {
    db.sqlite.close();
    db = new NodeDatabase();
    unlinkSync(path);
    rmdirSync(dir);
  }
});

test('native replacement, failed write, missing file, demo isolation and deletion', async () => {
  await initializeDatabase(db);
  const files = new Set<string>();
  jest.replaceProperty(photoFiles, 'native', true);
  jest.spyOn(photoFiles, 'write').mockImplementation(key => { files.add(key); });
  jest.spyOn(photoFiles, 'remove').mockImplementation(key => { files.delete(key); });
  jest.spyOn(photoFiles, 'uri').mockImplementation(key => files.has(key) ? key : null);
  Object.assign(db, { databasePath: 'kitchen.db' });
  const id = await recipes.create(db, dish, jpeg);
  const first = await readPhoto(db, id);
  expect(first).toMatch(/^[A-F0-9]{32}$/);
  await recipes.update(db, id, dish, jpeg);
  const second = await readPhoto(db, id);
  expect(second).not.toEqual(first);
  expect([...files]).toEqual([second]);
  await db.execAsync("CREATE TRIGGER fail BEFORE INSERT ON recipe_photos BEGIN SELECT RAISE(ABORT,'full'); END");
  await expect(recipes.update(db, id, dish, jpeg)).rejects.toThrow('full');
  expect([...files]).toEqual([second]);
  expect(await readPhoto(db, id)).toBe(second);
  Object.assign(db, { databasePath: ':memory:' });
  expect(await readPhoto(db, id)).toBeNull();
  Object.assign(db, { databasePath: 'kitchen.db' });
  await recipes.remove(db, id);
  expect(files.size).toBe(0);
  expect(await readPhoto(db, id)).toBeNull();
  await db.execAsync('DROP TRIGGER fail');
  const missing = await recipes.create(db, dish, jpeg);
  files.clear();
  expect(await readPhoto(db, missing)).toBeNull();
});

test('quick changes use current decimal stock, clamp at zero and leave unknown amounts alone', async () => {
  await initializeDatabase(db);
  const id = await inventory.saveByName(db, { name: 'milk', quantity: 0.1, unit: 'L' });
  await Promise.all([inventory.adjust(db, id, 1), inventory.adjust(db, id, 1)]);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 0.3, unit: 'L' });
  await inventory.update(db, { ingredientId: id, quantity: 0.1, unit: 'cup' });
  await inventory.adjust(db, id, -1);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: 0, unit: 'cup' });
  await inventory.update(db, { ingredientId: id, quantity: null, unit: null });
  expect(await inventory.adjust(db, id, 1)).toBe(false);
  expect(await inventory.get(db, id)).toMatchObject({ quantity: null });
});

test('account files stay pinned on replacement and foreign photo keys cannot be read or removed', async () => {
  Object.assign(db, { databasePath: 'account.db' });
  await initializeAccountDatabase(db, { ownerId: 'owner', projectId: 'project' });
  const profile = await db.getFirstAsync<{ id: string }>('SELECT id FROM sync_profile');
  jest.replaceProperty(photoFiles, 'native', true);
  const write = jest.spyOn(photoFiles, 'write').mockImplementation(() => {});
  const remove = jest.spyOn(photoFiles, 'remove').mockImplementation(() => {});
  const uri = jest.spyOn(photoFiles, 'uri').mockImplementation(key => key);
  const id = await recipes.create(db, dish, jpeg);
  const first = await readPhoto(db, id);
  expect(first?.startsWith(profile!.id + '/')).toBe(true);
  await recipes.update(db, id, dish, jpeg);
  expect(write).toHaveBeenCalledTimes(2);
  expect(await readPhoto(db, id)).not.toEqual(first);
  expect(remove).not.toHaveBeenCalled();
  uri.mockClear();
  // A corrupt link to an old guest file must fail closed, even during cleanup.
  await db.runAsync('UPDATE recipe_photos SET file_key = ?', 'A'.repeat(32));
  expect(await readPhoto(db, id)).toBeNull();
  expect(uri).not.toHaveBeenCalled();
  await recipes.remove(db, id);
  expect(remove).not.toHaveBeenCalled();
});
