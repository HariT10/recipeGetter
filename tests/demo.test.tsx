import { expect, jest, test } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { initializeDatabase } from '@/database/migrations';
import { seedDemo } from '@/demo/kitchen';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from './database/nodeDatabase';

const mockPersonal = new NodeDatabase();
const mockDemo = Object.assign(new NodeDatabase(), { databasePath: ':memory:' });
jest.mock('expo-sqlite', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const context = React.createContext<NodeDatabase | null>(null);
  return {
    SQLiteProvider: ({ children, databaseName }: React.PropsWithChildren<{ databaseName: string }>) => (
      <context.Provider value={databaseName === ':memory:' ? mockDemo : mockPersonal}>{children}</context.Provider>
    ),
    useSQLiteContext: () => React.useContext(context),
  };
});

const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

test('demo switches the library and only returns to personal data after confirmation', async () => {
  try {
    await initializeDatabase(mockPersonal);
    await seedDemo(mockDemo);
    await recipes.create(mockPersonal, {
      name: 'Personal dish', categoryId: 1, ingredients: [{ name: 'rice', quantity: 2, unit: 'cup' }],
    });
    const before = await recipes.listForRecommendations(mockPersonal);
    await renderRouter('src/app', { initialUrl: '/recipes' });
    await screen.findByText('Personal dish');
    await press('Load Sample Data');
    await screen.findByText('Beans poriyal');
    expect(screen.queryByText('Personal dish')).toBeNull();
    expect(screen.queryByText('Load Sample Data')).toBeNull();
    await press('Remove Sample Data');
    await press('Cancel');
    await press('Remove Sample Data');
    await press('Remove Demo');
    await screen.findByText('Personal dish');
    expect(screen.queryByText('Beans poriyal')).toBeNull();
    expect(await recipes.listForRecommendations(mockPersonal)).toEqual(before);
  } finally {
    mockPersonal.sqlite.close();
    mockDemo.sqlite.close();
  }
});
