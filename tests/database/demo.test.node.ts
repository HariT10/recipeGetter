import { expect, test } from '@jest/globals';

import { seedDemo } from '@/demo/kitchen';
import { recommend, type Request } from '@/domain/recommendations';
import { categories } from '@/repositories/categories';
import { cookingHistory } from '@/repositories/cookingHistory';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './nodeDatabase';

test('demo loading is isolated and repeatable with varied household recommendations', async () => {
  const db = Object.assign(new NodeDatabase(), { databasePath: 'recipe-getter.db' });
  try {
    await expect(seedDemo(db)).rejects.toThrow(/temporary/);
    expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 0 });
    db.databasePath = ':memory:';
    await seedDemo(db);
    await seedDemo(db);
    const groups = await categories.list(db);
    const dishes = await recipes.listForRecommendations(db);
    expect(groups.map((group) => dishes.filter((dish) => dish.categoryId === group.id).length)).toEqual([5, 8, 8, 3]);
    expect((await recipes.list(db)).every((recipe) => recipe.instructions)).toBe(true);
    const count = (await ingredients.list(db)).length;
    expect(count).toBeGreaterThanOrEqual(40);
    expect(count).toBeLessThanOrEqual(60);
    const stock = await inventory.list(db);
    const staples = await pantryStaples.list(db);
    const find = (request: Request) => recommend({
      recipes: dishes, source: { type: 'kitchen', inventory: stock }, request, staples,
    });
    const singles = find({ type: 'dish' });
    const meals = find({ type: 'meal', categoryIds: groups.filter((g) => g.isDefault).map((g) => g.id) });
    const ready = singles.eligible.filter((item) => item.status === 'READY').length;
    const check = singles.eligible.length - ready;
    const near = singles.nearMatches.length;
    expect(Math.min(ready, check, near, meals.eligible.length)).toBeGreaterThanOrEqual(3);
    expect(singles.nearMatches.flatMap((item) => item.checks.map((line) => line.state)))
      .toEqual(expect.arrayContaining(['INSUFFICIENT', 'MISSING']));
    expect(await cookingHistory.list(db)).toEqual([]);
    expect(await favourites.list(db)).toEqual([]);
    expect(await feedback.list(db)).toEqual([]);
  } finally {
    db.sqlite.close();
  }
});
