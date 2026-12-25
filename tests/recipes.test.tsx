import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import { initializeDatabase } from '@/database/migrations';
import { categories } from '@/repositories/categories';
import { ingredients } from '@/repositories/ingredients';
import { readPhoto } from '@/repositories/photos';
import { recipes } from '@/repositories/recipes';

import * as picker from '@/utils/pickPhoto';

import { NodeDatabase } from './database/nodeDatabase';

// Only the Expo native provider is replaced. The screens call the real repositories.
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

const open = () => renderRouter('src/app', { initialUrl: '/recipes' });
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const enter = async (label: string, text: string) =>
  fireEvent.changeText(await screen.findByLabelText(label), text);

async function respond(text: string) {
  const buttons = jest.mocked(Alert.alert).mock.lastCall?.[2];
  const choice = buttons?.find((item) => item.text === text);
  expect(choice).toBeDefined();
  await act(async () => { await choice?.onPress?.(); });
}

function seed(name: string, categoryId = 1) {
  return recipes.create(mockDb, {
    name, categoryId, instructions: 'Simmer for 10 minutes.',
    ingredients: [{ name: 'rice', quantity: 100, unit: 'g' }],
  });
}

test('an empty collection offers creation and opens the saved dish outside the tab bar', async () => {
  await open();
  expect(await screen.findByText('Start your cookbook')).toBeTruthy();
  await press('Add Recipe');
  expect(screen.queryByText('My Kitchen')).toBeNull();
  await enter('Recipe name', 'Lemon rice');
  await press('Base');
  await enter('Ingredient 1 name', 'ricE');
  await enter('Ingredient 1 quantity', '150');
  await press('Ingredient 1 unit');
  await press('g');
  await press('Add ingredient');
  await enter('Ingredient 2 name', 'sal');
  await press('salt');
  await enter('Ingredient 2 quantity', '0,5');
  await press('Ingredient 2 unit');
  await press('g');
  await enter('Cooking instructions', 'Steam the rice.');
  await press('Save Recipe');
  expect(await screen.findByRole('header', { name: 'Lemon rice' })).toBeTruthy();
  expect(await screen.findByText('0.5 g')).toBeTruthy();
  expect(screen.queryByText('Steam the rice.')).toBeNull();
  await press('How to Make');
  expect(screen.getByText('Steam the rice.')).toBeTruthy();
  await press('How to Make');
  expect(screen.queryByText('Steam the rice.')).toBeNull();
  await press('Back');
  expect(await button('Lemon rice, Base, 2 ingredients')).toBeTruthy();
  expect(await ingredients.findByName(mockDb, 'rice')).toBeTruthy();
});

test('required fields, invalid amounts and normalized duplicate names block a save', async () => {
  await open();
  await press('Add Recipe');
  await press('Save Recipe');
  for (const message of ['Enter a recipe name.', 'Choose a category.', 'Enter an ingredient name.',
    'Enter a number above zero.', 'Choose a unit.']) {
    expect(screen.getByText(message)).toBeTruthy();
  }
  await enter('Recipe name', 'Rice');
  await press('Base');
  await enter('Ingredient 1 name', 'Brown rice');
  await enter('Ingredient 1 quantity', '0');
  expect(screen.getByText('Enter a number above zero.')).toBeTruthy();
  await enter('Ingredient 1 quantity', '100');
  await press('Ingredient 1 unit');
  await press('g');
  await press('Add ingredient');
  await enter('Ingredient 2 name', '  BROWN   RICE  ');
  await enter('Ingredient 2 quantity', '1');
  await press('Ingredient 2 unit');
  await press('kg');
  await press('Save Recipe');
  expect(screen.getByText(/Already added/)).toBeTruthy();
  expect(await recipes.list(mockDb)).toEqual([]);
  expect(await ingredients.findByName(mockDb, 'brown rice')).toBeNull();
  await press('Remove ingredient 2');
  await press('Remove ingredient 1');
  expect(screen.getByText('Add at least one ingredient.')).toBeTruthy();
});

test('visible Remove buttons drop only the selected row, renumber the rest and clear its errors', async () => {
  await open();
  await press('Add Recipe');
  await enter('Recipe name', 'Rice bowl');
  await press('Veggie Dish');
  await enter('Cooking instructions', 'Stir and serve.');
  await enter('Ingredient 1 name', 'rice');
  await enter('Ingredient 1 quantity', '1.5');
  await press('Ingredient 1 unit');
  await press('cup');
  await press('Add ingredient');
  await enter('Ingredient 2 name', 'mistake');
  await press('Add ingredient');
  await enter('Ingredient 3 name', 'pepper');
  await enter('Ingredient 3 quantity', '0.5');
  await press('Ingredient 3 unit');
  await press('pinch');
  expect(screen.getAllByText('Remove ×')).toHaveLength(3);
  await press('Save Recipe');
  expect(screen.getByText('Choose a unit.')).toBeTruthy();
  expect(await recipes.list(mockDb)).toEqual([]);
  await press('Remove ingredient 2');
  expect(screen.queryByText('Choose a unit.')).toBeNull();
  expect(screen.queryByText('Enter a number above zero.')).toBeNull();
  expect(screen.queryByText('Ingredient 3')).toBeNull();
  expect(screen.getByLabelText('Ingredient 2 name').props.value).toBe('pepper');
  await press('Add ingredient');
  await press('Save Recipe');
  await screen.findByRole('header', { name: 'Rice bowl' });
  const [saved] = await recipes.list(mockDb);
  expect(await recipes.get(mockDb, saved.id)).toMatchObject({
    name: 'Rice bowl', categoryId: 3, instructions: 'Stir and serve.',
    ingredients: [{ quantity: 1.5, unit: 'cup' }, { quantity: 0.5, unit: 'pinch' }],
  });
  expect(await ingredients.findByName(mockDb, 'mistake')).toBeNull();
});

test('editing removes a recipe line while retaining the shared ingredient and other recipes', async () => {
  const other = await seed('Plain rice');
  const rice = await ingredients.findByName(mockDb, 'rice');
  const id = await recipes.create(mockDb, {
    name: 'Rice and peas', categoryId: 1, ingredients: [
      { name: 'rice', quantity: 1, unit: 'kg' }, { name: 'peas', quantity: 150, unit: 'g' },
    ],
  });
  await open();
  await press('Rice and peas, Base, 2 ingredients');
  await press('Edit');
  await enter('Recipe name', 'Peas');
  await press('Remove ingredient 1');
  expect(screen.getByLabelText('Ingredient 1 name').props.value).toBe('peas');
  await enter('Ingredient 1 quantity', '1,25');
  await press('Ingredient 1 unit');
  await press('tbsp');
  await press('Add ingredient');
  await press('Save Recipe');
  await screen.findByRole('header', { name: 'Peas' });
  expect((await recipes.get(mockDb, id))?.ingredients).toEqual([
    { ingredientId: (await ingredients.findByName(mockDb, 'peas'))?.id, quantity: 1.25, unit: 'tbsp' },
  ]);
  expect(await ingredients.findByName(mockDb, 'rice')).toEqual(rice);
  expect((await recipes.get(mockDb, other))?.ingredients[0].ingredientId).toBe(rice?.id);
});

test('a dirty form allows continuing edits or explicitly discarding them', async () => {
  await open();
  await press('Add Recipe');
  await enter('Recipe name', 'Unsaved dish');
  await enter('Ingredient 1 name', 'ginger');
  await press('Cancel');
  await respond('Keep editing');
  expect(screen.getByDisplayValue('Unsaved dish')).toBeTruthy();
  await press('Cancel');
  await respond('Discard');
  expect(await screen.findByText('Start your cookbook')).toBeTruthy();
  expect(await ingredients.findByName(mockDb, 'ginger')).toBeNull();
});

test('editing refreshes details and listing, deletion requires confirmation', async () => {
  const id = await seed('Plain rice');
  await open();
  await press('Plain rice, Base, 1 ingredient');
  await press('Edit');
  expect(await screen.findByDisplayValue('Plain rice')).toBeTruthy();
  await enter('Recipe name', 'Green rice');
  await press('Veggie Dish');
  await enter('Ingredient 1 quantity', '250');
  await enter('Cooking instructions', '');
  await press('Save Recipe');
  expect(await screen.findByText('250 g')).toBeTruthy();
  expect(screen.queryByText('How to Make')).toBeNull();
  await press('Back');
  await press('Green rice, Veggie Dish, 1 ingredient');
  await press('Delete Recipe');
  await respond('Cancel');
  expect(await recipes.get(mockDb, id)).toBeTruthy();
  await press('Delete Recipe');
  await respond('Delete');
  expect(await screen.findByText('Start your cookbook')).toBeTruthy();
  expect(await recipes.get(mockDb, id)).toBeNull();
});

test('search and category filters intersect, with a separate no-match state', async () => {
  await seed('Brown rice');
  await seed('Rice salad', 3);
  await seed('Carrots', 3);
  await open();
  await enter('Search recipes', '  RICE ');
  await press('Veggie Dish');
  expect(await button(/^Rice salad,/)).toBeTruthy();
  expect(screen.queryByText('Brown rice')).toBeNull();
  expect(screen.queryByText('Carrots')).toBeNull();
  await press('All');
  expect(await button(/^Brown rice,/)).toBeTruthy();
  await enter('Search recipes', 'nonsense');
  expect(screen.getByText('No matching recipes')).toBeTruthy();
  await press('Clear filters');
  expect(await button(/^Carrots,/)).toBeTruthy();
});

test('manage custom categories, protect defaults and explain occupied category deletion', async () => {
  const used = await categories.create(mockDb, 'Breakfast');
  await seed('Porridge', used);
  await open();
  await press('Categories');
  expect(await screen.findByText('Default categories')).toBeTruthy();
  expect(screen.queryByLabelText('Delete Base')).toBeNull();
  expect(screen.queryByLabelText('Rename Meat Dish')).toBeNull();
  await press('Delete Breakfast');
  expect(jest.mocked(Alert.alert).mock.lastCall?.[1]).toMatch(/another category/);
  await enter('Category name', ' base ');
  await press('Add category');
  expect(screen.getByText('This category already exists.')).toBeTruthy();
  await enter('Category name', 'Snacks');
  await press('Add category');
  await press('Rename Snacks');
  await enter('Category name', 'Tea time');
  await press('Save category');
  await press('Delete Tea time');
  await respond('Cancel');
  expect(await button('Delete Tea time')).toBeTruthy();
  await press('Delete Tea time');
  await respond('Delete');
  await waitFor(() => expect(screen.queryByText('Tea time')).toBeNull());
  await press('Rename Breakfast');
  await enter('Category name', 'Brunch');
  await press('Save category');
  await button('Rename Brunch');
  await press('Back');
  expect(await button('Porridge, Brunch, 1 ingredient')).toBeTruthy();
});

test('a read error is distinct from an empty collection and can be retried', async () => {
  jest.spyOn(recipes, 'listCards').mockRejectedValueOnce(new Error('disk unavailable'));
  await open();
  expect(await screen.findByText(/Couldn’t load/)).toBeTruthy();
  expect(screen.queryByText('Start your cookbook')).toBeNull();
  await press('Try again');
  expect(await screen.findByText('Start your cookbook')).toBeTruthy();
});

test('a failed save preserves the edit and lets the cook retry', async () => {
  const id = await seed('Lentils');
  await open();
  await press(/^Lentils,/);
  await press('Edit');
  await enter('Recipe name', 'Spiced lentils');
  jest.spyOn(recipes, 'update').mockRejectedValueOnce(new Error('disk full'));
  await press('Save Recipe');
  expect(await screen.findByText(/Couldn’t save this recipe/)).toBeTruthy();
  expect(screen.getByDisplayValue('Spiced lentils')).toBeTruthy();
  expect((await recipes.get(mockDb, id))?.name).toBe('Lentils');
  await press('Save Recipe');
  expect(await screen.findByRole('header', { name: 'Spiced lentils' })).toBeTruthy();
});

test('an unreadable photo falls back without losing access to the recipe', async () => {
  await recipes.create(mockDb, {
    name: 'Rice bowl', categoryId: 1, ingredients: [{ name: 'rice', quantity: 1, unit: 'cup' }],
  }, '/9j/AA==');
  await open();
  await fireEvent(await screen.findByLabelText('Recipe photo'), 'error');
  expect(screen.queryByLabelText('Recipe photo')).toBeNull();
  await press(/Rice bowl, Base/);
  expect(await screen.findByText('1 cup')).toBeTruthy();
});

test('editing a photo keeps the saved copy until the user saves replacement or removal', async () => {
  const id = await seed('Lime rice');
  const pick = jest.spyOn(picker, 'pickPhoto')
    .mockResolvedValueOnce({ data: '/9j/AA==' })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ data: '/9j/AQ==' });
  await open();
  await press(/Lime rice, Base/);
  await press('Edit');
  await press('Choose photo');
  await press('Replace photo');
  await button('Remove photo');
  expect(await readPhoto(mockDb, id)).toBeNull();
  await press('Save Recipe');
  await button('Edit');
  expect(await readPhoto(mockDb, id)).toContain('/9j/AA==');
  await press('Edit');
  await press('Replace photo');
  await press('Save Recipe');
  await button('Edit');
  expect(await readPhoto(mockDb, id)).toContain('/9j/AQ==');
  await press('Edit');
  await press('Remove photo');
  await press('Save Recipe');
  await button('Edit');
  expect(await readPhoto(mockDb, id)).toBeNull();
  expect(pick).toHaveBeenCalledTimes(3);
});

test('paste preview corrects errors and appends to the existing recipe', async () => {
  const id = await seed('Lemon rice');
  await open();
  await press(/Lemon rice, Base/);
  await press('Edit');
  await press('Paste Ingredients');
  await enter('Ingredient list', '1 cup rice\n1/0 tsp turmeric');
  expect(await screen.findByText(/rice is already included/)).toBeTruthy();
  expect((await button('Save Recipe')).props.accessibilityState.disabled).toBe(true);
  await enter('Ingredient list', '½ tsp turmeric\nSalt to taste\nWater as needed');
  await press('Add to recipe');
  await press('Save Recipe');
  await button('Edit');
  expect((await recipes.get(mockDb, id))?.ingredients).toHaveLength(4);
  expect(screen.getByText('To taste')).toBeTruthy();
  expect(screen.getByText('As needed')).toBeTruthy();
});
