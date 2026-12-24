import { expect, jest, test } from '@jest/globals';
import { fireEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Platform } from 'react-native';

// Native SQLite is unavailable in the navigation renderer. Data tests use real SQLite.
jest.mock('expo-sqlite', () => ({
  SQLiteProvider: ({ children }: React.PropsWithChildren) => children,
}));

// Expo Router exposes tabs as buttons with their position in the label on iOS.
const tabRole = Platform.OS === 'ios' ? 'button' : 'tab';

test('launches on Home with exactly three bottom tabs in order', async () => {
  const router = await renderRouter('src/app');

  expect(router.getPathname()).toBe('/');
  expect(screen.getByRole('header', { name: 'Home' })).toBeTruthy();
  expect(screen.getAllByRole(tabRole)).toEqual([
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
  ]) {
    const label = new RegExp(`^${name}\\b`);
    await fireEvent.press(screen.getByRole(tabRole, { name: label }));
    expect(router.getPathname()).toBe(path);
    expect(screen.getByRole(tabRole, { name: label, selected: true })).toBeTruthy();
    expect(screen.getByRole('header', { name })).toBeTruthy();
  }
});
