import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Dimensions, Platform, StyleSheet } from 'react-native';

import { initializeDatabase } from '@/database/migrations';
import * as training from '@/domain/ml/training';
import { categories } from '@/repositories/categories';
import { cookingHistory } from '@/repositories/cookingHistory';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './database/nodeDatabase';

// Exercise the actual router, repositories, migrations and SQLite engine.
let mockDb: NodeDatabase;
jest.mock('expo-sqlite', () => ({
  SQLiteProvider: ({ children }: React.PropsWithChildren) => children,
  useSQLiteContext: () => mockDb,
}));

beforeEach(async () => {
  mockDb = new NodeDatabase();
  await initializeDatabase(mockDb);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockDb.sqlite.close();
});

const open = () => renderRouter('src/app');
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const select = async (name: string) => fireEvent.press(await screen.findByRole('radio', { name }));
const tab = async (name: RegExp) =>
  fireEvent.press(await screen.findByRole(Platform.OS === 'ios' ? 'button' : 'tab', { name }));
const enter = async (label: string, value: string) => fireEvent.changeText(await screen.findByLabelText(label), value);

function save(name: string, categoryId: number, ingredient = 'rice', quantity = 150) {
  return recipes.create(mockDb, {
    name, categoryId, instructions: 'Steam until tender.',
    ingredients: [{ name: ingredient, quantity, unit: 'g' }],
  });
}

// The only previously cooked dish is also the only like. Removing that event
// eliminates all feature variation. Only two of the ten dishes are in Base.
async function ratedKitchen() {
  const first = await save('Apple', 1);
  const second = await save('Berry', 1);
  const ids = [first, second];
  for (let i = 2; i < 10; i++) ids.push(await save(`Dish ${i}`, 2));
  const time = Date.now() - 10_000;
  const event = await cookingHistory.record(mockDb, {
    kind: 'dish', recipeIds: [second], source: 'recipe', surprise: false, categoryFiltered: false,
  }, time);
  for (const id of ids) {
    await feedback.set(mockDb, { kind: 'dish', recipeIds: [id] }, id === second ? 'like' : 'dislike', time + 1);
  }
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 300, unit: 'g' });
  return { ids, event };
}

const dishOrder = () => screen.getAllByText(/^(Apple|Berry)$/).map((item) => item.props.children);

test('both sources reuse the dish fit, Surprise Me bypasses it and removing feedback restores standard order', async () => {
  await ratedKitchen();
  const train = jest.spyOn(training, 'trainPreferenceModel');
  await open();
  await press('Base');
  await press('Find Recipes');
  expect(await screen.findByText('Personalized')).toBeTruthy();
  expect(dishOrder()).toEqual(['Berry', 'Apple']);
  await fireEvent.press(screen.getAllByText('You have everything!')[0]);
  await press('Surprise Me');
  expect(await screen.findByText('Your surprise')).toBeTruthy();
  expect(screen.queryByText('Personalized')).toBeNull();
  const draw = screen.getByText(/^(Apple|Berry)$/).props.children;
  await press('Try Another');
  expect(screen.queryByText(draw)).toBeNull();
  await select('Quick Select');
  await press('rice');
  await press('Find Recipes');
  expect(await screen.findByText('Personalized')).toBeTruthy();
  expect(dishOrder()).toEqual(['Berry', 'Apple']);
  expect(screen.getAllByText('Check amounts')).toHaveLength(2);
  expect(train).toHaveBeenCalledTimes(1);
  await press('Remove like for Berry');
  await button('Like Berry');
  expect(screen.queryByText('Personalized')).toBeNull();
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
  await press('Like Berry');
  expect(await screen.findByText('Personalized')).toBeTruthy();
  expect(train).toHaveBeenCalledTimes(2);
});

test('cooking, undo and deleting the training event refresh predictions on the existing search', async () => {
  const { event } = await ratedKitchen();
  const train = jest.spyOn(training, 'trainPreferenceModel');
  await open();
  await press('Base');
  await press('Find Recipes');
  await screen.findByText('Personalized');
  await fireEvent.press(screen.getAllByText('I Cooked This')[1]);
  await press('Just Record Cooking');
  await button('Undo');
  await waitFor(() => expect(screen.queryByText('Personalized')).toBeNull());
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
  await press('Undo');
  expect(await screen.findByText('Personalized')).toBeTruthy();
  expect(train).toHaveBeenCalledTimes(1);
  await tab(/^Recipes\b/);
  await cookingHistory.remove(mockDb, event);
  await tab(/^Home\b/);
  await button('Remove like for Berry');
  expect(screen.queryByText('Personalized')).toBeNull();
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
});

test('Undo stays reachable when cooking moves a card beyond the visible page', async () => {
  const { ids } = await ratedKitchen();
  for (const id of ids) {
    await feedback.set(mockDb, { kind: 'dish', recipeIds: [id] }, id === ids[1] ? 'dislike' : 'like');
  }
  await open();
  await press('Find Recipes');
  await screen.findByText('Personalized');
  await fireEvent.press(screen.getAllByText('I Cooked This')[0]);
  await press('Just Record Cooking');
  await screen.findByText('Dish 5');
  await press('Undo');
  expect(await screen.findByText('Apple')).toBeTruthy();
  expect(screen.queryByText('Dish 5')).toBeNull();
  expect(await cookingHistory.list(mockDb)).toHaveLength(1);
});

test('a failed dish fit leaves complete meals personalized and meal edits only refit that model', async () => {
  const { ids } = await ratedKitchen();
  const side = await save('Salad', 3);
  for (const id of ids) {
    await feedback.set(mockDb, { kind: 'meal', recipeIds: [side, id] },
      id === ids[1] ? 'like' : 'dislike');
  }
  const train = jest.spyOn(training, 'trainPreferenceModel').mockImplementationOnce(() => {
    throw new Error('Training failed');
  });
  await open();
  // Saved inventory starts the first search immediately.
  await button('Apple, Base');
  await button('Remove like for Berry');
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
  expect(screen.queryByText('Personalized')).toBeNull();
  await select('Meals');
  await press('Meat Dish');
  await press('Find Meals');
  expect(await screen.findByText('Personalized')).toBeTruthy();
  expect(dishOrder()).toEqual(['Berry', 'Apple']);
  expect(screen.getAllByText('Ready to cook')).toHaveLength(2);
  train.mockClear();
  await press('Like Apple + Salad');
  await button('Remove like for Apple + Salad');
  expect(train.mock.calls.map(([kind]) => kind)).toEqual(['meal']);
  await press('Remove like for Berry + Salad');
  await button('Like Berry + Salad');
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
  expect(screen.queryByText('Personalized')).toBeNull();
  await select('Dishes');
  await press('Base');
  await press('Find Recipes');
  expect(await screen.findByText('Personalized')).toBeTruthy();
});

test('a failed feedback refresh discards the old order and retry reads the retained votes', async () => {
  await ratedKitchen();
  await open();
  await press('Base');
  await press('Find Recipes');
  await screen.findByText('Personalized');
  jest.spyOn(feedback, 'list').mockRejectedValueOnce(new Error('Read failed'));
  await press('Remove like for Berry');
  await button('Retry loading feedback');
  expect(screen.queryByText('Personalized')).toBeNull();
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
  await press('Retry loading feedback');
  await button('Like Berry');
  expect(screen.queryByText('Personalized')).toBeNull();
  expect(dishOrder()).toEqual(['Apple', 'Berry']);
});

test('empty collection links to recipe creation without inventing recommendations', async () => {
  const router = await open();
  expect(await screen.findByText('Save your first recipe')).toBeTruthy();
  expect(screen.queryByText('Surprise Me')).toBeNull();
  await press('Add Recipe');
  expect(router.getPathname()).toBe('/recipe-form');
});

test('a failed read can be retried without treating it as an empty collection', async () => {
  jest.spyOn(recipes, 'listForRecommendations').mockRejectedValueOnce(new Error('unavailable'));
  await open();
  expect(await screen.findByText(/Couldn’t load your kitchen/)).toBeTruthy();
  expect(screen.queryByText('Save your first recipe')).toBeNull();
  await press('Try again');
  expect(await screen.findByText('Save your first recipe')).toBeTruthy();
});

test('dish filtering, quantities, saved details and refreshed stock after a kitchen edit', async () => {
  const id = await save('Lemon rice', 1);
  await save('Stuffed peppers', 3);
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 150, unit: 'g' });
  const router = await open();
  await press('Base');
  await press('Find Recipes');
  expect(await screen.findByText('Ready to cook')).toBeTruthy();
  expect(screen.queryByText('Stuffed peppers')).toBeNull();
  expect(screen.getByText('1 found')).toBeTruthy();
  await press(/You have everything/);
  expect(screen.getByText('rice · 150 g available')).toBeTruthy();
  await press('Lemon rice, Base');
  expect(router.getPathname()).toBe(`/recipe/${id}`);
  await press('How to Make');
  expect(screen.getByText('Steam until tender.')).toBeTruthy();
  await press('Back');
  await tab(/^My Kitchen\b/);
  await press('Edit rice, 150 g');
  await enter('Quantity', '100');
  await press('Save Ingredient');
  await button('Edit rice, 100 g');
  await tab(/^Home\b/);
  expect(await screen.findByText('rice · short by 50 g')).toBeTruthy();
  expect(screen.queryByText('Ready to cook')).toBeNull();
  expect(screen.queryByText('Stuffed peppers')).toBeNull();
});

test('quick selection is temporary, ignores stock and includes enabled staples', async () => {
  await save('Salt rice', 1);
  await save('Carrot salad', 3, 'carrot');
  await save('Salt crust', 2, 'salt');
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 500, unit: 'g' });
  await inventory.saveByName(mockDb, { name: 'salt', quantity: 0, unit: null });
  const before = await inventory.list(mockDb);
  await open();
  await button('Find Recipes');
  const reads = jest.spyOn(inventory, 'list');
  const changes = () => mockDb.getFirstAsync<{ count: number }>('SELECT total_changes() AS count');
  const writes = await changes();
  expect(writes?.count).toBeGreaterThan(0);
  await select('Quick Select');
  await press('Find Recipes');
  expect(await screen.findByText('Missing rice · need 150 g')).toBeTruthy();
  expect(screen.getByText('Check salt · need 150 g')).toBeTruthy();
  await enter('Search ingredients', '  RIC ');
  await press('rice');
  await press('carrot');
  await press('carrot');
  await press('Find Recipes');
  expect(await screen.findByText('Check rice · need 150 g')).toBeTruthy();
  expect(screen.getByText('Missing carrot · need 150 g')).toBeTruthy();
  await press('Clear selection');
  await press('Find Recipes');
  expect(await screen.findByText('Missing rice · need 150 g')).toBeTruthy();
  expect(reads).not.toHaveBeenCalled();
  expect(await changes()).toEqual(writes);
  await select('My Kitchen');
  await press('Find Recipes');
  expect(await screen.findByText('salt · short by 150 g')).toBeTruthy();
  expect(screen.getByText('Ready to cook')).toBeTruthy();
  expect(await inventory.list(mockDb)).toEqual(before);
});

test('meal categories default to all built-ins, missing categories never yield partial suggestions', async () => {
  await save('Rice bowl', 1);
  await save('Rice salad', 3);
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 200, unit: 'g' });
  await open();
  await select('Meals');
  for (const name of ['Base', 'Meat Dish', 'Veggie Dish']) {
    expect(await screen.findByRole('button', { name, selected: true })).toBeTruthy();
  }
  await press('Find Meals');
  expect(await screen.findByText('No recipes saved for Meat Dish.')).toBeTruthy();
  expect(screen.queryByText('Rice bowl')).toBeNull();
  await press('Meat Dish');
  await press('Find Meals');
  expect(await screen.findByText('Near matches')).toBeTruthy();
  expect(screen.getByText('rice · short by 100 g')).toBeTruthy();
  expect(screen.queryByText('Meal ideas')).toBeNull();
  await press('Surprise Me');
  expect(await screen.findByText('No matching meals.')).toBeTruthy();
  expect(screen.queryByText('Rice salad')).toBeNull();
  await press('Base');
  await press('Veggie Dish');
  expect(await screen.findByText('Select at least one category.')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Find Meals', disabled: true })).toBeTruthy();
});

test('complete meals group tappable custom and default dishes, using Quick Select without amounts', async () => {
  const categoryId = await categories.create(mockDb, 'Side');
  await save('Plain rice', 1);
  const id = await save('Side salad', categoryId, 'carrot');
  const router = await open();
  await select('Quick Select');
  await press('rice');
  await press('carrot');
  await select('Meals');
  await press('Meat Dish');
  await press('Veggie Dish');
  await press('Side');
  await press('Find Meals');
  expect(await screen.findByText('Meal ideas')).toBeTruthy();
  expect(screen.getByText('Check amounts')).toBeTruthy();
  expect(await button('Plain rice, Base')).toBeTruthy();
  await press('Side salad, Side');
  expect(router.getPathname()).toBe(`/recipe/${id}`);
  await press('Back');
  await press('Surprise Me');
  expect(await screen.findByText('Your surprise')).toBeTruthy();
  await press('Try Another');
  expect(await button('Side salad, Side')).toBeTruthy();
  expect(await inventory.list(mockDb)).toEqual([]);
});

test('Surprise Me can reroll and never offers a near match', async () => {
  await save('Steamed rice', 1);
  await save('Spiced rice', 1);
  await save('Missing lentils', 1, 'lentils');
  await inventory.saveByName(mockDb, { name: 'rice', quantity: null, unit: null });
  await open();
  await press('Surprise Me');
  expect(await screen.findByText('Your surprise')).toBeTruthy();
  expect(screen.getByText('Check amounts')).toBeTruthy();
  const initial = screen.getByText(/^(Steamed|Spiced) rice$/).props.children;
  await press('Try Another');
  expect(screen.queryByText(initial)).toBeNull();
  expect(screen.queryByText('Missing lentils')).toBeNull();
  expect(screen.getByText(/^(Steamed|Spiced) rice$/)).toBeTruthy();
});

test('pantry and recipe changes invalidate previously displayed suggestions on focus', async () => {
  const id = await save('Salt dish', 1, 'salt');
  const salt = await ingredients.findByName(mockDb, 'salt');
  await open();
  await press('Find Recipes');
  expect(await screen.findByText('Check salt · need 150 g')).toBeTruthy();
  await tab(/^Recipes\b/);
  await pantryStaples.update(mockDb, { ingredientId: salt!.id, enabled: false });
  await tab(/^Home\b/);
  expect(await screen.findByText('Missing salt · need 150 g')).toBeTruthy();
  await tab(/^Recipes\b/);
  await recipes.remove(mockDb, id);
  await tab(/^Home\b/);
  await waitFor(() => expect(screen.queryByText('Salt dish')).toBeNull());
  expect(await screen.findByText('Save your first recipe')).toBeTruthy();
});

test('deleting a selected category never silently reduces a requested meal', async () => {
  const side = await categories.create(mockDb, 'Extra');
  await save('Rice bowl', 1);
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 150, unit: 'g' });
  await open();
  await select('Meals');
  await press('Meat Dish');
  await press('Veggie Dish');
  await press('Extra');
  await press('Find Meals');
  expect(await screen.findByText('No recipes saved for Extra.')).toBeTruthy();
  await tab(/^Recipes\b/);
  await categories.remove(mockDb, side);
  await tab(/^Home\b/);
  expect(await screen.findByText(/A selected category was removed/)).toBeTruthy();
  expect(screen.queryByText('Meal ideas')).toBeNull();
  await press('Find Meals');
  expect(await button('Rice bowl, Base')).toBeTruthy();
});

test.each([
  { name: 'standard screen', width: 390, height: 844, fontScale: 1 },
  { name: 'narrow screen with enlarged text', width: 320, height: 568, fontScale: 1.5 },
])('RecommendationCard wraps its action row on $name without losing interactions', async ({ width, height, fontScale }) => {
  await save('Rice bowl', 1);
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 150, unit: 'g' });
  const initial = Dimensions.get('window');
  Dimensions.set({ window: { ...initial, width, height, fontScale } });
  let view: Awaited<ReturnType<typeof open>> | undefined;
  try {
    view = await open();
    await press('Find Recipes');
    const cook = await button('I Cooked This');
    const like = await button('Like Rice bowl');
    expect(StyleSheet.flatten(cook.parent?.parent?.props.style)).toMatchObject({
      flexDirection: 'row', flexWrap: 'wrap',
    });
    expect(StyleSheet.flatten(cook.parent?.props.style)).toMatchObject({
      flexGrow: 1, flexShrink: 1, maxWidth: '100%', minWidth: Math.round(168 * Math.min(fontScale, 2)),
    });
    await fireEvent.press(like);
    expect(await button('Remove like for Rice bowl')).toBeTruthy();
    await fireEvent.press(cook);
    expect(await screen.findByText('Update your kitchen inventory?')).toBeTruthy();
    await press('Cancel');
  } finally {
    view?.unmount();
    Dimensions.set({ window: initial });
  }
});
