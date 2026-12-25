import { Tabs, type TabsScreenOptions } from 'expo-router/js-tabs';
import { Platform } from 'react-native';

import { Icon, type SymbolName } from '@/components/Controls';
import { colors, typography } from '@/theme/tokens';

function tabOptions(title: string, symbol: SymbolName): TabsScreenOptions {
  return {
    title,
    // Preserve the tab position announced by Expo Router on iOS.
    tabBarAccessibilityLabel: Platform.OS === 'android' ? title : undefined,
    tabBarIcon: ({ color, size }) => <Icon name={symbol} color={typeof color === 'string' ? color : colors.primary} size={size} />,
  };
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: typography.tab,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.divider },
      }}
    >
      <Tabs.Screen name="index" options={tabOptions('Home', 'home-outline')} />
      <Tabs.Screen
        name="kitchen"
        options={tabOptions('My Kitchen', 'fridge-outline')}
      />
      <Tabs.Screen
        name="recipes"
        options={tabOptions('Recipes', 'book-open-page-variant-outline')}
      />
    </Tabs>
  );
}
