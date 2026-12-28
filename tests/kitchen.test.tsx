import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Dimensions, StyleSheet } from 'react-native';

import { initializeDatabase } from '@/database/migrations';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './database/nodeDatabase';

// Only the native context is replaced. Writes go to a fresh SQLite database.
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

const open = () => renderRouter('src/app', { initialUrl: '/kitchen' });
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await button(name));
const enter = async (label: string, text: string) =>
  fireEvent.changeText(await screen.findByLabelText(label), text);
const staple = (name: string, checked: boolean) => screen.findByRole('switch', { name, checked });

async function respond(text: string) {
  const choice = jest.mocked(Alert.alert).mock.lastCall?.[2]?.find((item) => item.text === text);
  expect(choice).toBeDefined();
  await act(async () => { await choice?.onPress?.(); });
}

test('empty inventory, autocomplete from a recipe, add, edit and confirmed removal', async () => {
  const recipeId = await recipes.create(mockDb, {
    name: 'Rice bowl', categoryId: 1, ingredients: [{ name: 'brown rice', quantity: 100, unit: 'g' }],
  });
  const original = await recipes.get(mockDb, recipeId);
  const router = await open();
  expect(await screen.findByText('What’s in your kitchen?')).toBeTruthy();
  expect(screen.getByText('0 ingredients')).toBeTruthy();
  await press('Add Ingredient');
  expect(router.getPathname()).toBe('/inventory-form');
  await enter('Ingredient name', 'RICE');
  await press('brown rice');
  await press('Save Ingredient');
  expect(await screen.findByText('Ingredient added.')).toBeTruthy();
  expect(router.getPathname()).toBe('/kitchen');
  expect(screen.getByText('1 ingredient')).toBeTruthy();
  await press('Edit brown rice, Quantity unknown');
  await enter('Quantity', '1,25');
  await press('kg');
  await press('Save Ingredient');
  expect(await screen.findByText('Ingredient updated.')).toBeTruthy();
  expect(await button('Edit brown rice, 1.25 kg')).toBeTruthy();
  expect(await inventory.list(mockDb)).toEqual([
    { ingredientId: original?.ingredients[0].ingredientId, quantity: 1.25, unit: 'kg' },
  ]);
  await press('Remove brown rice');
  await respond('Cancel');
  expect(await inventory.list(mockDb)).toHaveLength(1);
  await press('Remove brown rice');
  await respond('Remove');
  expect(await screen.findByText('Ingredient removed.')).toBeTruthy();
  expect(await screen.findByText('0 ingredients')).toBeTruthy();
  expect(await recipes.get(mockDb, recipeId)).toEqual(original);
  expect(await ingredients.findByName(mockDb, 'brown rice')).toBeTruthy();
});

test('stock forms offer cooking units and preserve decimal measurements on edit', async () => {
  await open();
  await press('Add Ingredient');
  await enter('Ingredient name', 'vinegar');
  await enter('Quantity', '2.5');
  for (const unit of ['cup', 'tbsp', 'tsp', 'pinch']) expect(await button(unit)).toBeTruthy();
  await press('tsp');
  await press('Save Ingredient');
  await press('Edit vinegar, 2.5 tsp');
  expect(await screen.findByDisplayValue('2.5')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'tsp', selected: true })).toBeTruthy();
  await press('cup');
  await press('Save Ingredient');
  expect(await button('Edit vinegar, 2.5 cup')).toBeTruthy();
  expect(await inventory.list(mockDb)).toMatchObject([{ quantity: 2.5, unit: 'cup' }]);
});

test('invalid quantities, missing names, orphan units and normalized duplicates show inline errors', async () => {
  await inventory.saveByName(mockDb, { name: 'soy milk', quantity: 1, unit: 'L' });
  await open();
  await press('Add Ingredient');
  await press('kg');
  await press('Save Ingredient');
  expect(screen.getByText('Enter an ingredient name.')).toBeTruthy();
  expect(screen.getByText(/Enter a quantity or select No unit/)).toBeTruthy();
  await enter('Ingredient name', ' SOY   MILK ');
  await enter('Quantity', '-3');
  expect(screen.getByText(/Already in My Kitchen/)).toBeTruthy();
  expect(screen.getByText('Enter zero or a positive number.')).toBeTruthy();
  await press('Save Ingredient');
  expect(await inventory.list(mockDb)).toHaveLength(1);
  await enter('Ingredient name', 'Oat Milk');
  await enter('Quantity', '0');
  await press('No unit');
  await press('Save Ingredient');
  expect(await button('Edit oat milk, 0')).toBeTruthy();
  expect(await ingredients.findByName(mockDb, 'oat milk')).toBeTruthy();
  await press('Edit oat milk, 0');
  await enter('Ingredient name', 'soy milk');
  await press('Save Ingredient');
  expect(screen.getByText(/Already in My Kitchen/)).toBeTruthy();
  expect(await inventory.list(mockDb)).toHaveLength(2);
});

test('discarding a draft requires confirmation and creates no ingredient', async () => {
  await open();
  await press('Add Ingredient');
  await enter('Ingredient name', 'Vanilla extract');
  await press('Cancel');
  await respond('Keep editing');
  expect(screen.getByDisplayValue('Vanilla extract')).toBeTruthy();
  await press('Cancel');
  await respond('Discard');
  expect(await screen.findByText('0 ingredients')).toBeTruthy();
  expect(await ingredients.findByName(mockDb, 'vanilla extract')).toBeNull();
});

test('search normalizes names and distinguishes no results from empty stock', async () => {
  await inventory.saveByName(mockDb, { name: 'mint leaves', quantity: null, unit: null });
  await inventory.saveByName(mockDb, { name: 'apples', quantity: 3, unit: 'count' });
  await open();
  await enter('Search ingredients', '  MINT    Le ');
  expect(await screen.findByText('1 of 2 ingredients')).toBeTruthy();
  expect(screen.queryByText('apples')).toBeNull();
  await enter('Search ingredients', 'tomatoes');
  expect(await screen.findByText('No matching ingredients')).toBeTruthy();
  await press('Show all ingredients');
  expect(await button('Edit apples, 3 pieces')).toBeTruthy();
  expect(screen.getByText('2 ingredients')).toBeTruthy();
});

test('default staples are protected and toggling one leaves explicit inventory untouched', async () => {
  const id = await inventory.saveByName(mockDb, { name: 'salt', quantity: 10, unit: 'g' });
  await open();
  await press('Pantry Staples');
  expect(await screen.findByText('Default staples and spices')).toBeTruthy();
  expect(screen.queryByLabelText('Remove staple salt')).toBeNull();
  await fireEvent.press(await staple('salt', true));
  expect(await staple('salt', false)).toBeTruthy();
  expect(await screen.findByText('Staple disabled.')).toBeTruthy();
  await press('Back');
  expect(await button('Edit salt, 10 g')).toBeTruthy();
  await press('Pantry Staples');
  await fireEvent.press(await staple('salt', false));
  expect(await staple('salt', true)).toBeTruthy();
  expect(await pantryStaples.get(mockDb, id)).toEqual({ ingredientId: id, enabled: true });
});

test('custom staples reuse inventory names, prevent duplicates and require removal confirmation', async () => {
  const id = await inventory.saveByName(mockDb, { name: 'dried thyme', quantity: null, unit: null });
  await open();
  await press('Pantry Staples');
  await press('Add Staple');
  expect(screen.getByText('Enter an ingredient name.')).toBeTruthy();
  await enter('Staple name', ' SALT ');
  await press('Add Staple');
  expect(screen.getByText(/already a pantry staple/)).toBeTruthy();
  await enter('Staple name', 'thy');
  await press('dried thyme');
  await press('Add Staple');
  await fireEvent.press(await staple('dried thyme', true));
  expect(await staple('dried thyme', false)).toBeTruthy();
  await press('Remove staple dried thyme');
  await respond('Cancel');
  expect(await pantryStaples.get(mockDb, id)).toMatchObject({ enabled: false });
  await press('Remove staple dried thyme');
  await respond('Remove');
  await waitFor(() => expect(screen.queryByLabelText('Remove staple dried thyme')).toBeNull());
  expect(await pantryStaples.get(mockDb, id)).toBeNull();
  expect(await inventory.get(mockDb, id)).toBeTruthy();
  await enter('Staple name', 'Seaweed');
  await press('Back');
  await respond('Keep editing');
  await press('Add Staple');
  expect(await staple('seaweed', true)).toBeTruthy();
  expect(await inventory.list(mockDb)).toHaveLength(1);
});

test('inventory read, save and removal failures are recoverable without data loss', async () => {
  jest.spyOn(inventory, 'list').mockRejectedValueOnce(new Error('database unavailable'));
  await open();
  expect(await screen.findByText(/Couldn’t load your inventory/)).toBeTruthy();
  expect(screen.queryByText('0 ingredients')).toBeNull();
  await press('Try again');
  expect(await screen.findByText('0 ingredients')).toBeTruthy();
  await press('Add Ingredient');
  await enter('Ingredient name', 'peas');
  jest.spyOn(inventory, 'saveByName').mockRejectedValueOnce(new Error('disk full'));
  await press('Save Ingredient');
  expect(await screen.findByText(/Couldn’t save this ingredient/)).toBeTruthy();
  expect(screen.getByDisplayValue('peas')).toBeTruthy();
  await press('Save Ingredient');
  jest.spyOn(inventory, 'remove').mockRejectedValueOnce(new Error('busy'));
  await press('Remove peas');
  await respond('Remove');
  expect(await screen.findByText(/Couldn’t remove/)).toBeTruthy();
  expect(await button('Remove peas')).toBeTruthy();
});

test('failed staple changes keep the last saved state and the typed name', async () => {
  await open();
  await press('Pantry Staples');
  jest.spyOn(pantryStaples, 'update').mockRejectedValueOnce(new Error('busy'));
  await fireEvent.press(await staple('salt', true));
  expect(await screen.findByText(/Couldn’t save your pantry changes/)).toBeTruthy();
  expect(await staple('salt', true)).toBeTruthy();
  await enter('Staple name', 'vinegar');
  jest.spyOn(pantryStaples, 'addByName').mockRejectedValueOnce(new Error('busy'));
  await press('Add Staple');
  expect(await screen.findByText(/Couldn’t save your pantry changes/)).toBeTruthy();
  expect(screen.getByDisplayValue('vinegar')).toBeTruthy();
  await press('Add Staple');
  expect(await staple('vinegar', true)).toBeTruthy();
});

test.each([
  { name: 'standard screen', width: 390, height: 844, fontScale: 1 },
  { name: 'narrow screen with enlarged text', width: 320, height: 568, fontScale: 1.5 },
])('inventory rows wrap cleanly on $name and keep adjust and remove controls usable', async ({ width, height, fontScale }) => {
  await inventory.saveByName(mockDb, { name: 'basmati rice', quantity: 2, unit: 'kg' });
  const initial = Dimensions.get('window');
  Dimensions.set({ window: { ...initial, width, height, fontScale } });
  let view: Awaited<ReturnType<typeof open>> | undefined;
  try {
    view = await open();
    const edit = await button('Edit basmati rice, 2 kg');
    expect(StyleSheet.flatten(edit.parent?.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(StyleSheet.flatten(edit.props.style)).toMatchObject({
      flexGrow: 1, flexShrink: 1, maxWidth: '100%', minWidth: Math.round(160 * Math.min(fontScale, 2)),
    });
    await press('Increase basmati rice');
    expect(await button('Edit basmati rice, 2.1 kg')).toBeTruthy();
    await press('Decrease basmati rice');
    expect(await button('Edit basmati rice, 2 kg')).toBeTruthy();
    await press('Remove basmati rice');
    await respond('Remove');
    expect(await screen.findByText('Ingredient removed.')).toBeTruthy();
  } finally {
    view?.unmount();
    Dimensions.set({ window: initial });
  }
});

test('kitchen feedback banners can be dismissed manually and success messages auto-dismiss', async () => {
  await inventory.saveByName(mockDb, { name: 'olive oil', quantity: 1, unit: 'L' });
  jest.spyOn(inventory, 'remove').mockRejectedValueOnce(new Error('busy'));
  await open();
  await press('Remove olive oil');
  await respond('Remove');
  expect(await screen.findByText(/Couldn’t remove/)).toBeTruthy();
  await press('Dismiss message');
  expect(screen.queryByText(/Couldn’t remove/)).toBeNull();

  const realSetTimeout = globalThis.setTimeout;
  const timers: (() => void)[] = [];
  const spy = jest.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...args: unknown[]) => {
    if (ms === 4000) {
      timers.push(fn);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }
    return realSetTimeout(fn, ms, ...args);
  }) as typeof setTimeout);
  try {
    await press('Remove olive oil');
    await respond('Remove');
    expect(await screen.findByText('Ingredient removed.')).toBeTruthy();
    expect(timers).toHaveLength(1);
    await act(async () => { timers[0](); });
    expect(screen.queryByText('Ingredient removed.')).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
