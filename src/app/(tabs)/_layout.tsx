import { Tabs, type TabsScreenOptions } from 'expo-router/js-tabs';
import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type SymbolName } from '@/components/Controls';
import { colors, spacing, typography } from '@/theme/tokens';

function tabOptions(title: string, symbol: SymbolName): TabsScreenOptions {
  return {
    title,
    // Preserve the tab position announced by Expo Router on iOS.
    tabBarAccessibilityLabel: Platform.OS === 'android' ? title : undefined,
    tabBarIcon: ({ color, size }) => <Icon name={symbol} color={typeof color === 'string' ? color : colors.primary} size={size} />,
  };
}

export default function TabLayout() {
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const paddingBottom = Math.max(bottom, spacing.small);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: typography.tab,
        tabBarLabelPosition: 'below-icon',
        tabBarStyle: {
          backgroundColor: colors.surface, borderTopColor: colors.divider, paddingBottom,
          paddingTop: spacing.tiny, height: 40 + Math.ceil(18 * fontScale) + paddingBottom,
        },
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
