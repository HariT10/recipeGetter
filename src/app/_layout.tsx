import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';

import { Kitchen } from '@/components/Demo';
import { databaseName, initializeDatabase } from '@/database/migrations';
import { colors } from '@/theme/tokens';

export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName={databaseName} onInit={initializeDatabase}>
      <StatusBar style="dark" />
      <Kitchen>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="inventory-form" />
          <Stack.Screen name="pantry" />
          <Stack.Screen name="recipe/[id]" />
          <Stack.Screen name="recipe-form" />
          <Stack.Screen name="categories" />
          <Stack.Screen name="history" />
        </Stack>
      </Kitchen>
    </SQLiteProvider>
  );
}
