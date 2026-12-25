import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Platform } from 'react-native';

import { initializeDatabase } from '@/database/migrations';

import { NodeDatabase } from './database/nodeDatabase';

let mockDb: NodeDatabase;

jest.mock('expo-sqlite', () => ({
  SQLiteProvider: ({ children }: React.PropsWithChildren) => children,
  useSQLiteContext: () => mockDb,
}));

beforeEach(async () => {
  mockDb = new NodeDatabase();
  await initializeDatabase(mockDb);
});

afterEach(() => mockDb.sqlite.close());

// Expo Router exposes tabs as buttons with their position in the label on iOS.
const tabRole = Platform.OS === 'ios' ? 'button' : 'tab';
const headings = { Home: 'What are we cooking today?', 'My Kitchen': 'My Kitchen', Recipes: 'My Recipes' };

test('launches on Home with exactly three bottom tabs in order', async () => {
  const router = await renderRouter('src/app');

  expect(router.getPathname()).toBe('/');
  expect(screen.getByRole('header', { name: headings.Home })).toBeTruthy();
  // Home also contains a regular Add Recipe button on an empty installation.
  const tabs = screen.getAllByRole(tabRole).filter((item) => item.props.accessibilityState?.selected != null);
  expect(tabs).toEqual([
    screen.getByRole(tabRole, { name: /^Home\b/, selected: true }),
    screen.getByRole(tabRole, { name: /^My Kitchen\b/ }),
    screen.getByRole(tabRole, { name: /^Recipes\b/ }),
  ]);
});

test('selecting a tab changes the visible screen and active route', async () => {
  const router = await renderRouter('src/app');

  for (const [name, path] of [
    ['My Kitchen', '/kitchen'],
    ['Recipes', '/recipes'],
    ['Home', '/'],
  ] as const) {
    const label = new RegExp(`^${name}\\b`);
    await fireEvent.press(screen.getByRole(tabRole, { name: label }));
    expect(router.getPathname()).toBe(path);
    expect(screen.getByRole(tabRole, { name: label, selected: true })).toBeTruthy();
    expect(screen.getByRole('header', { name: headings[name] })).toBeTruthy();
  }
});
