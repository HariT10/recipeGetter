import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AccountProvider } from '@/components/auth/AccountProvider';
import { colors } from '@/theme/tokens';

export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  return (
    <AccountProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="auth/callback" />
        <Stack.Screen name="inventory-form" />
        <Stack.Screen name="pantry" />
        <Stack.Screen name="recipe/[id]" />
        <Stack.Screen name="recipe-form" />
        <Stack.Screen name="categories" />
        <Stack.Screen name="history" />
      </Stack>
    </AccountProvider>
  );
}
