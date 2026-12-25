import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeDatabase, migrations } from '@/database/migrations';
import { defaultStapleNames, namedEntries } from '@/domain/kitchen';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

let db: NodeDatabase;

beforeEach(async () => {
  db = new NodeDatabase();
  await initializeDatabase(db);
});

afterEach(() => db.sqlite.close());

test('one normalized name is shared by recipe, pantry and inventory without changing the recipe', async () => {
  const recipeId = await recipes.create(db, {
    name: 'Soup', categoryId: 1, ingredients: [{ name: 'Bay leaf', quantity: 1, unit: 'count' }],
  });
  const original = await recipes.get(db, recipeId);
  const id = await inventory.saveByName(db, { name: ' BAY   leaf ', quantity: null, unit: null });
  expect(id).toBe(original?.ingredients[0].ingredientId);
  expect(await pantryStaples.addByName(db, 'bay leaf')).toBe(id);
  const moved = await inventory.saveByName(db, { name: 'thyme', quantity: 0.25, unit: 'g' }, id);
  expect(await inventory.get(db, id)).toBeNull();
  expect(await inventory.get(db, moved)).toEqual({ ingredientId: moved, quantity: 0.25, unit: 'g' });
  expect(await pantryStaples.get(db, id)).toMatchObject({ enabled: true });
  expect(await ingredients.get(db, id)).toEqual({ id, name: 'bay leaf' });
  expect(await inventory.remove(db, moved)).toBe(true);
  expect(await ingredients.get(db, moved)).toMatchObject({ name: 'thyme' });
  expect(await pantryStaples.remove(db, id)).toBe(true);
  await expect(ingredients.remove(db, id)).rejects.toThrow(/foreign key/i);
  expect(await recipes.get(db, recipeId)).toEqual(original);
  expect(await db.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
});

test('duplicate adds and conflicting edits roll back without overwriting either row', async () => {
  const a = await inventory.saveByName(db, { name: 'apple', quantity: 5, unit: 'count' });
  const b = await inventory.saveByName(db, { name: 'pear', quantity: null, unit: null });
  const original = await inventory.list(db);
  const duplicate = { name: '  ＰＥＡＲ ', quantity: 0, unit: null };
  await expect(inventory.saveByName(db, duplicate)).rejects.toThrow(/unique/i);
  await expect(inventory.saveByName(db, duplicate, a)).rejects.toThrow(/unique/i);
  expect(await inventory.list(db)).toEqual(original);

  await pantryStaples.addByName(db, 'pear');
  await pantryStaples.update(db, { ingredientId: b, enabled: false });
  await expect(pantryStaples.addByName(db, 'PEAR')).rejects.toThrow(/unique/i);
  expect(await pantryStaples.get(db, b)).toMatchObject({ enabled: false });
});

test('invalid and stale edits cannot leak new ingredients', async () => {
  const before = await ingredients.list(db);
  await expect(inventory.saveByName(db, { name: 'oats', quantity: -1, unit: 'kg' })).rejects.toThrow();
  await expect(inventory.saveByName(db, { name: 'milk', quantity: 1, unit: 'L' }, 999)).rejects.toThrow();
  await db.execAsync(`CREATE TRIGGER reject_staple BEFORE INSERT ON pantry_staples
    BEGIN SELECT RAISE(ABORT, 'write failed'); END`);
  await expect(pantryStaples.addByName(db, 'ginger')).rejects.toThrow(/write failed/);
  expect(await ingredients.list(db)).toEqual(before);
  expect(await inventory.list(db)).toEqual([]);
  expect(db.sqlite.isTransaction).toBe(false);
});

test('built-ins match the migration and remain protected when disabled', async () => {
  const defaults = namedEntries(await ingredients.list(db), await pantryStaples.list(db));
  expect(defaults.map(({ name }) => name).sort()).toEqual([...defaultStapleNames].sort());
  for (const { ingredientId } of defaults) {
    await pantryStaples.update(db, { ingredientId, enabled: false });
    expect(await pantryStaples.remove(db, ingredientId)).toBe(false);
    expect(await pantryStaples.get(db, ingredientId)).toMatchObject({ enabled: false });
  }
});

test('a version 1 kitchen can have a custom staple with a smaller ID than any default', async () => {
  const old = new NodeDatabase();
  try {
    await migrations[0](old);
    await old.execAsync('PRAGMA user_version = 1');
    const id = (await old.runAsync("INSERT INTO ingredients(name) VALUES ('coriander')")).lastInsertRowId;
    await initializeDatabase(old);
    expect(await pantryStaples.addByName(old, 'coriander')).toBe(id);
    expect(await pantryStaples.remove(old, id)).toBe(true);
    expect(await pantryStaples.list(old)).toHaveLength(defaultStapleNames.length);
  } finally {
    old.sqlite.close();
  }
});

test('simultaneous stock and pantry additions reuse a single ingredient ID', async () => {
  const [stock, staple] = await Promise.all([
    inventory.saveByName(db, { name: 'Rice flour', quantity: 2, unit: null }),
    pantryStaples.addByName(db, ' RICE  FLOUR '),
  ]);
  expect(stock).toBe(staple);
  expect(await inventory.get(db, stock)).toMatchObject({ quantity: 2, unit: null });
  expect(await pantryStaples.get(db, stock)).toMatchObject({ enabled: true });
});

test('edits, removals and disabled staples persist across a real SQLite file reopen', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'sprint-4-'));
  const file = join(folder, 'kitchen.db');
  let disk = new NodeDatabase(file);
  try {
    await initializeDatabase(disk);
    const [salt] = await pantryStaples.list(disk);
    await pantryStaples.update(disk, { ...salt, enabled: false });
    const id = await pantryStaples.addByName(disk, 'coconut oil');
    await inventory.saveByName(disk, { name: 'coconut oil', quantity: 0.75, unit: 'L' });
    await inventory.saveByName(disk, { name: 'coconut oil', quantity: 0, unit: 'ml' }, id);
    const gone = await pantryStaples.addByName(disk, 'cocoa');
    await inventory.saveByName(disk, { name: 'cocoa', quantity: null, unit: null });
    await pantryStaples.remove(disk, gone);
    await inventory.remove(disk, gone);
    disk.sqlite.close();

    disk = new NodeDatabase(file);
    await initializeDatabase(disk);
    expect(await pantryStaples.get(disk, salt.ingredientId)).toMatchObject({ enabled: false });
    expect(await pantryStaples.get(disk, id)).toMatchObject({ enabled: true });
    expect(await inventory.list(disk)).toEqual([{ ingredientId: id, quantity: 0, unit: 'ml' }]);
    expect(await pantryStaples.get(disk, gone)).toBeNull();
    expect(await ingredients.get(disk, gone)).toMatchObject({ name: 'cocoa' });
    expect(await disk.getAllAsync('PRAGMA foreign_key_check')).toEqual([]);
  } finally {
    disk.sqlite.close();
    unlinkSync(file);
    rmdirSync(folder);
  }
});
