import { useRouter } from 'expo-router';
import { type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cardShadow, colors, radius, sizes, spacing, typography } from '@/theme/tokens';

import { Action } from './Controls';

export function Page({ children, title, cancel, action, fallback = '/recipes' }: {
  children: ReactNode;
  title: string;
  cancel?: boolean;
  action?: ReactNode;
  fallback?: '/' | '/recipes' | '/kitchen';
}) {
  const router = useRouter();
  const back = () => router.canGoBack() ? router.back() : router.replace(fallback);
  return (
    <SafeAreaView style={page.screen}>
      <KeyboardAvoidingView style={page.width} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          {cancel
            ? <Action variant="text" label="Cancel" onPress={back} />
            : <Action variant="text" label="Back" iconOnly icon="chevron-left" onPress={back} />}
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {action ?? <View style={styles.space} />}
        </View>
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function LoadState({ failed, retry, missing, message }: {
  failed: boolean;
  retry: () => void;
  missing?: boolean;
  message?: string;
}) {
  return (
    <View style={page.center}>
      {failed || missing ? (
        <>
          <Text accessibilityRole="alert" style={styles.message}>
            {message ?? (missing ? 'This recipe is no longer available.' : 'Couldn’t load your recipes. Please try again.')}
          </Text>
          <Action label="Try again" onPress={retry} variant="soft" />
        </>
      ) : <ActivityIndicator accessibilityLabel="Loading" color={colors.primary} />}
    </View>
  );
}

export const page = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  width: { flex: 1, alignSelf: 'center', maxWidth: sizes.maxWidth, width: '100%' },
  content: { padding: spacing.page, gap: spacing.large, paddingBottom: spacing.roomy },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.large, gap: spacing.medium },
  heading: { ...typography.heading, color: colors.ink, flexShrink: 1 },
  title: { ...typography.title, color: colors.ink },
  label: { ...typography.label, color: colors.ink },
  note: { ...typography.note, color: colors.muted },
  card: {
    backgroundColor: colors.surface, borderColor: colors.divider, borderWidth: 1, borderRadius: radius.card,
    padding: spacing.compact, gap: spacing.small, ...cardShadow,
  },
  group: { gap: spacing.small },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.small, alignItems: 'center' },
  row: { flexDirection: 'row', gap: spacing.small, alignItems: 'center', justifyContent: 'space-between' },
  grow: { flex: 1, minWidth: 0 },
  footer: { gap: spacing.small, paddingHorizontal: spacing.page, paddingVertical: spacing.compact },
  divider: { borderTopWidth: 1, borderColor: colors.divider },
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.medium, paddingVertical: spacing.small, gap: spacing.small,
  },
  title: { ...typography.card, flex: 1, textAlign: 'center', color: colors.ink },
  space: { width: sizes.touch },
  message: { ...typography.body, color: colors.ink, textAlign: 'center' },
});
