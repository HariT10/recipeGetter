import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, spacing, typography } from '@/theme/tokens';

type PlaceholderScreenProps = {
  title: string;
  symbol: SymbolViewProps['name'];
  description: string;
};

export function PlaceholderScreen({ title, symbol, description }: PlaceholderScreenProps) {
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <SymbolView name={symbol} size={44} tintColor={colors.accent} />
        </View>
        <Text accessibilityRole="header" style={styles.heading}>
          {title}
        </Text>
        <Text style={styles.description}>{description}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.large,
    gap: spacing.small,
  },
  icon: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
    width: 96,
    height: 96,
    borderRadius: 48,
    marginBottom: spacing.medium,
  },
  heading: {
    ...typography.heading,
    color: colors.ink,
    textAlign: 'center',
  },
  description: {
    ...typography.body,
    maxWidth: 320,
    color: colors.muted,
    textAlign: 'center',
  },
});
