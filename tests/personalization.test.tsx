import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import { initializeDatabase } from '@/database/migrations';
import { cookingHistory } from '@/repositories/cookingHistory';
import { inventory } from '@/repositories/inventory';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';
import { getTrainingData } from '@/repositories/trainingData';

import { NodeDatabase } from './database/nodeDatabase';

let mockDb: NodeDatabase;
jest.mock('expo-sqlite', () => ({
  SQLiteProvider: ({ children }: React.PropsWithChildren) => children,
  useSQLiteContext: () => mockDb,
}));

beforeEach(async () => {
  mockDb = new NodeDatabase();
  await initializeDatabase(mockDb);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  mockDb.sqlite.close();
});

const open = (initialUrl = '/') => renderRouter('src/app', { initialUrl });
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const select = async (name: string) => fireEvent.press(await screen.findByRole('radio', { name }));
function save(name = 'Pilaf', categoryId = 1) {
  return recipes.create(mockDb, { name, categoryId, ingredients: [{ name: 'rice', quantity: 100, unit: 'g' }] });
}

async function respond(label: string) {
  const choice = jest.mocked(Alert.alert).mock.lastCall?.[2]?.find((item) => item.text === label);
  expect(choice).toBeDefined();
  await act(async () => { await choice?.onPress?.(); });
}

test('favourites filter works with categories and reflects a change in recipe details', async () => {
  const id = await save();
  await save('Rice salad', 3);
  await open('/recipes');
  await press('Add Pilaf to favourites');
  expect(await button('Remove Pilaf from favourites')).toBeTruthy();
  expect(await favourites.list(mockDb)).toMatchObject([{ recipeId: id }]);
  await press('Favourites');
  expect(screen.queryByText('Rice salad')).toBeNull();
  await press('Veggie Dish');
  expect(await screen.findByText('No matching recipes')).toBeTruthy();
  await press('Base');
  await press('Pilaf, Base, 1 ingredient');
  await press('Remove Pilaf from favourites');
  expect(await button('Add Pilaf to favourites')).toBeTruthy();
  await press('Back');
  expect(await screen.findByText('No favourites yet')).toBeTruthy();
  await press('All');
  expect(await button('Rice salad, Veggie Dish, 1 ingredient')).toBeTruthy();
  expect(await favourites.list(mockDb)).toEqual([]);
});

test('manual cooking supports undo and confirmed deletion from history while preserving the recipe', async () => {
  const id = await save();
  const router = await open('/recipes');
  await press('History');
  expect(router.getPathname()).toBe('/history');
  expect(await screen.findByText('No cooking history yet')).toBeTruthy();
  await press('Back');
  await press('Pilaf, Base, 1 ingredient');
  await press('I Cooked This');
  await press('Just Record Cooking');
  expect(await screen.findByText('Added to history')).toBeTruthy();
  expect(await cookingHistory.list(mockDb)).toMatchObject([{
    source: 'recipe', kind: 'dish', categoryFiltered: false, dishes: [{ recipeId: id, name: 'Pilaf' }],
  }]);
  await press('Undo');
  expect(await cookingHistory.list(mockDb)).toEqual([]);
  await press('I Cooked This');
  await press('Just Record Cooking');
  await button('Undo');
  await press('Back');
  await press('History');
  expect(await screen.findByText('Pilaf')).toBeTruthy();
  await press(/^Delete history entry for Pilaf/);
  await respond('Cancel');
  expect(await cookingHistory.list(mockDb)).toHaveLength(1);
  await press(/^Delete history entry for Pilaf/);
  await respond('Delete');
  expect(await screen.findByText('No cooking history yet')).toBeTruthy();
  expect(await recipes.get(mockDb, id)).toBeTruthy();
  expect((await getTrainingData(mockDb)).recipes[0].timesCooked).toBe(0);
});

test('a dish rating can be replaced and cleared without changing recommendations or inventory', async () => {
  const id = await save();
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 100, unit: 'g' });
  const before = await inventory.list(mockDb);
  await open();
  await press('Base');
  await press('Find Recipes');
  await button('Like Pilaf');
  expect(await feedback.list(mockDb)).toEqual([]);
  await press('Like Pilaf');
  await button('Remove like for Pilaf');
  await press('Dislike Pilaf');
  await button('Remove dislike for Pilaf');
  expect(await feedback.list(mockDb)).toMatchObject([{ kind: 'dish', recipeIds: [id], rating: 'dislike' }]);
  expect(screen.getByText('Ready to cook')).toBeTruthy();
  await press('Remove dislike for Pilaf');
  await button('Dislike Pilaf');
  expect(await feedback.list(mockDb)).toEqual([]);
  await press('I Cooked This');
  await press('Just Record Cooking');
  await button('Undo');
  expect(await cookingHistory.list(mockDb)).toMatchObject([{
    kind: 'dish', source: 'kitchen', categoryFiltered: true, surprise: false,
    dishes: [{ recipeId: id, categoryName: 'Base' }],
  }]);
  expect(await inventory.list(mockDb)).toEqual(before);
});

test('a surprise meal records both dishes once and keeps its feedback separate from a member', async () => {
  const a = await save();
  const b = await save('Salad', 3);
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 500, unit: 'g' });
  const stock = await inventory.list(mockDb);
  await open();
  await select('Quick Select');
  await press('rice');
  await select('Complete Meals');
  await press('Meat Dish');
  await press('Surprise Me');
  await press('Dislike Pilaf + Salad');
  await button('Remove dislike for Pilaf + Salad');
  await press('Like Pilaf + Salad');
  await button('Remove like for Pilaf + Salad');
  await press('I Cooked This');
  expect(await screen.findByText(/Quick Select only records cooking/)).toBeTruthy();
  expect(screen.queryByText('Deduct Ingredients')).toBeNull();
  expect(screen.queryByText('Edit Amounts Used')).toBeNull();
  await press('Just Record Cooking');
  await button('Undo');
  const events = await cookingHistory.list(mockDb);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    kind: 'meal', source: 'quick', surprise: true, categoryFiltered: true,
    dishes: [{ recipeId: a, categoryName: 'Base' }, { recipeId: b, categoryName: 'Veggie Dish' }],
  });
  await press('Pilaf, Base');
  await press('I Cooked This');
  expect(await screen.findByText(/Quick Select only records cooking/)).toBeTruthy();
  expect(screen.queryByText('Deduct Ingredients')).toBeNull();
  await press('Just Record Cooking');
  await button('Undo');
  expect(await cookingHistory.list(mockDb)).toMatchObject([
    { kind: 'dish', source: 'quick', surprise: true, dishes: [{ recipeId: a }] }, { kind: 'meal' },
  ]);
  await press('Back');
  await select('Individual Dishes');
  await press('Find Recipes');
  await press('Dislike Pilaf');
  await button('Remove dislike for Pilaf');
  const data = await getTrainingData(mockDb);
  expect(data.mealFeedback).toMatchObject([{ recipeIds: [a, b], rating: 'like' }]);
  expect(data.recipes.map((row) => row.rating)).toEqual(['dislike', null]);
  expect(await inventory.list(mockDb)).toEqual(stock);
  await select('Complete Meals');
  await press('Find Meals');
  await press('Remove like for Pilaf + Salad');
  await button('Like Pilaf + Salad');
  expect((await getTrainingData(mockDb)).mealFeedback).toEqual([]);
});

test('failed saves leave feedback and cooking unchanged and allow retry', async () => {
  await save();
  await open();
  await press('Find Recipes');
  jest.spyOn(feedback, 'set').mockRejectedValueOnce(new Error('busy'));
  await press('Like Pilaf');
  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toMatch(/save feedback/);
  expect(await feedback.list(mockDb)).toEqual([]);
  await press('Like Pilaf');
  await button('Remove like for Pilaf');
  jest.spyOn(cookingHistory, 'record').mockRejectedValueOnce(new Error('busy'));
  await press('I Cooked This');
  await press('Just Record Cooking');
  expect(await screen.findByText(/Couldn’t update cooking history/)).toBeTruthy();
  expect(await cookingHistory.list(mockDb)).toEqual([]);
  await press('Just Record Cooking');
  await waitFor(() => expect(screen.getByText('Added to history')).toBeTruthy());
  expect(await cookingHistory.list(mockDb)).toHaveLength(1);
});

test('a meal rating remains removable after its dishes move into the same category', async () => {
  const first = await save();
  const second = await save('Salad', 3);
  await feedback.set(mockDb, { kind: 'meal', recipeIds: [second, first] }, 'dislike');
  await recipes.update(mockDb, second, {
    name: 'Rice salad', categoryId: 1, ingredients: [{ name: 'rice', quantity: 1, unit: 'kg' }],
  });
  await open('/recipes');
  await press('History');
  await press('Review feedback');
  await press('Like Pilaf + Rice salad');
  expect((await getTrainingData(mockDb)).mealFeedback[0].rating).toBe('like');
  await press('Remove like for Pilaf + Rice salad');
  expect(await screen.findByText('No saved feedback.')).toBeTruthy();
  expect((await getTrainingData(mockDb)).mealFeedback).toEqual([]);
  expect(await cookingHistory.list(mockDb)).toEqual([]);
});

test('opening, editing and cancelling a deduction changes neither inventory nor history', async () => {
  await save();
  await inventory.saveByName(mockDb, { name: 'rice', quantity: 0.25, unit: 'kg' });
  const before = await inventory.list(mockDb);
  await open('/recipes');
  await press('Pilaf, Base, 1 ingredient');
  await press('Add Pilaf to favourites');
  await press('I Cooked This');
  expect(await screen.findByText('Update your kitchen inventory?')).toBeTruthy();
  expect(screen.getByText('Available · 0.25 kg')).toBeTruthy();
  expect(screen.getByText('Using · 100 g')).toBeTruthy();
  expect(screen.getByText('Remaining · 0.15 kg')).toBeTruthy();
  await press('Edit Amounts Used');
  await fireEvent.changeText(screen.getByLabelText('Amount used for rice'), '125');
  expect(screen.getByText('Remaining · 0.125 kg')).toBeTruthy();
  await press('Cancel');
  expect(screen.queryByText('Update your kitchen inventory?')).toBeNull();
  expect(await cookingHistory.list(mockDb)).toEqual([]);
  expect(await inventory.list(mockDb)).toEqual(before);
});

test('short amounts require correction or exclusion before a single edited deduction', async () => {
  const id = await recipes.create(mockDb, {
    name: 'Salad', categoryId: 1, ingredients: [
      { name: 'oil', quantity: 2, unit: 'tbsp' }, { name: 'onion', quantity: 2, unit: 'count' },
      { name: 'salt', quantity: 1, unit: 'pinch' },
    ],
  });
  const oil = await inventory.saveByName(mockDb, { name: 'oil', quantity: 20, unit: 'ml' });
  const onion = await inventory.saveByName(mockDb, { name: 'onion', quantity: 1, unit: 'count' });
  await open(`/recipe/${id}`);
  await press('I Cooked This');
  expect(await screen.findByText('Pantry staple with no recorded amount.')).toBeTruthy();
  expect(screen.getAllByText(/Not enough in stock/)).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Deduct Ingredients', disabled: true })).toBeTruthy();
  await press('Skip onion');
  await press('Edit Amounts Used');
  await fireEvent.changeText(screen.getByLabelText('Amount used for oil'), '-1');
  expect(screen.getByText(/Enter an amount above zero/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Amount used for oil'), '0,5');
  expect(screen.getByText('Remaining · 12.5 ml')).toBeTruthy();
  await press('Include onion');
  expect(screen.getByRole('button', { name: 'Deduct Ingredients', disabled: true })).toBeTruthy();
  await press('Skip onion');
  const confirm = await button('Deduct Ingredients');
  const saveEvent = jest.spyOn(cookingHistory, 'record');
  await act(async () => {
    await Promise.all([fireEvent.press(confirm), fireEvent.press(confirm)]);
  });
  expect(saveEvent).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Kitchen updated and cooking recorded')).toBeTruthy();
  expect(await inventory.get(mockDb, oil)).toMatchObject({ quantity: 12.5, unit: 'ml' });
  expect(await inventory.get(mockDb, onion)).toMatchObject({ quantity: 1 });
  expect(await cookingHistory.list(mockDb)).toHaveLength(1);
  await press('Undo');
  expect(await cookingHistory.list(mockDb)).toEqual([]);
  expect(await inventory.get(mockDb, oil)).toMatchObject({ quantity: 20, unit: 'ml' });
});

test('a complete meal refreshes Surprise Me and still offers Undo after the only match disappears', async () => {
  await save();
  await save('Side', 3);
  const rice = await inventory.saveByName(mockDb, { name: 'rice', quantity: 200, unit: 'g' });
  await open();
  await select('Complete Meals');
  await press('Meat Dish');
  await press('Surprise Me');
  await press('I Cooked This');
  expect(await screen.findByText('Using · 200 g')).toBeTruthy();
  expect(screen.getByText('Remaining · 0 g')).toBeTruthy();
  await press('Deduct Ingredients');
  expect(await screen.findByText('No matching meals.')).toBeTruthy();
  expect(await inventory.get(mockDb, rice)).toMatchObject({ quantity: 0 });
  expect(await cookingHistory.list(mockDb)).toMatchObject([{ kind: 'meal', surprise: true }]);
  await press('Undo');
  expect(await screen.findByText('Your surprise')).toBeTruthy();
  expect(await inventory.get(mockDb, rice)).toMatchObject({ quantity: 200 });
  expect(await cookingHistory.list(mockDb)).toEqual([]);
});

test('a changed stock amount requires a fresh preview and a second explicit confirmation', async () => {
  await save();
  const rice = await inventory.saveByName(mockDb, { name: 'rice', quantity: 200, unit: 'g' });
  await open();
  await press('Find Recipes');
  await press('I Cooked This');
  await screen.findByText('Remaining · 100 g');
  await inventory.update(mockDb, { ingredientId: rice, quantity: 120, unit: 'g' });
  await press('Deduct Ingredients');
  await press('Review Latest Amounts');
  expect(await screen.findByText('Remaining · 20 g')).toBeTruthy();
  expect(await cookingHistory.list(mockDb)).toEqual([]);
  await press('Deduct Ingredients');
  expect(await screen.findByText('rice · short by 80 g')).toBeTruthy();
  await inventory.update(mockDb, { ingredientId: rice, quantity: 500, unit: 'g' });
  await press('Undo');
  expect(await screen.findByText(/Nothing was undone/)).toBeTruthy();
  expect(await inventory.get(mockDb, rice)).toMatchObject({ quantity: 500 });
  expect(await cookingHistory.list(mockDb)).toHaveLength(1);
});
