import { Tabs, type TabsScreenOptions } from 'expo-router/js-tabs';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Platform } from 'react-native';

import { databaseName, initializeDatabase } from '@/database/migrations';
import { colors, typography } from '@/theme/tokens';

function tabOptions(title: string, symbol: SymbolViewProps['name']): TabsScreenOptions {
  return {
    title,
    // Preserve the tab position announced by Expo Router on iOS.
    tabBarAccessibilityLabel: Platform.OS === 'android' ? title : undefined,
    tabBarIcon: ({ color, size }) => <SymbolView name={symbol} tintColor={color} size={size} />,
  };
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName={databaseName} onInit={initializeDatabase}>
      <StatusBar style="dark" />
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.muted,
          tabBarLabelStyle: typography.tab,
          tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.divider },
        }}
      >
        <Tabs.Screen name="index" options={tabOptions('Home', { ios: 'house', android: 'home' })} />
        <Tabs.Screen
          name="kitchen"
          options={tabOptions('My Kitchen', { ios: 'refrigerator', android: 'kitchen' })}
        />
        <Tabs.Screen
          name="recipes"
          options={tabOptions('Recipes', { ios: 'book', android: 'menu_book' })}
        />
      </Tabs>
    </SQLiteProvider>
  );
}
