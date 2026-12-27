import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { Action, Icon } from '@/components/Controls';
import { LoadState, Page, page } from '@/components/Page';
import { FeedbackReview } from '@/components/personalization/FeedbackReview';
import type { CookingEvent } from '@/domain/personalization';
import { useFocusedData } from '@/hooks/useFocusedData';
import { cookingHistory } from '@/repositories/cookingHistory';
import { colors, spacing, typography } from '@/theme/tokens';
import { showAlert } from '@/utils/dialogs';

const sources = { recipe: 'Recipes', kitchen: 'My Kitchen', quick: 'Quick Select' };

export default function CookingHistoryScreen() {
  const db = useSQLiteContext();
  const { data, failed, retry } = useFocusedData(useCallback(() => cookingHistory.list(db), [db]));
  const [busy, setBusy] = useState(false);

  function confirmRemoval(event: CookingEvent) {
    const names = event.dishes.map((dish) => dish.name).join(', ');
    showAlert('Delete history entry?', `Remove “${names}” from cooking history? Saved recipes will stay in your cookbook.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await cookingHistory.remove(db, event.id);
            await retry();
          } catch {
            showAlert('Couldn’t delete this entry', 'Please try again.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  return (
    <Page title="Cooking History">
      {!data || failed ? (
        <LoadState failed={failed} retry={retry} message="Couldn’t load cooking history. Please try again." />
      ) : (
        <FlatList data={data} contentContainerStyle={styles.list} keyExtractor={(item) => String(item.id)}
          ListHeaderComponent={FeedbackReview}
          ListEmptyComponent={
            <View style={page.center}>
              <Icon name="history" size={40} />
              <Text style={page.title}>No cooking history yet</Text>
              <Text style={styles.note}>Tap “I Cooked This” on a recipe or recommendation to record it here.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const date = new Date(item.cookedAt).toLocaleString(undefined, {
              month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
            });
            return (
              <View style={page.card}>
                <View style={page.row}>
                  <View style={page.grow}>
                    <Text style={page.label}>{date}</Text>
                    <Text style={page.note}>
                      {item.kind === 'meal' ? 'Meal' : 'Dish'} · {sources[item.source]}{item.surprise && ' · Surprise Me'}
                    </Text>
                  </View>
                  <Action label={`Delete history entry for ${item.dishes.map((dish) => dish.name).join(', ')} on ${date}`}
                    variant="delete" iconOnly disabled={busy} onPress={() => confirmRemoval(item)}
                    icon="trash-can-outline" />
                </View>
                {item.dishes.map((dish) => (
                  <View key={dish.recipeId} style={styles.dish}>
                    <Text style={page.note}>{dish.categoryName}</Text>
                    <Text style={styles.name}>{dish.name}</Text>
                  </View>
                ))}
              </View>
            );
          }}
        />
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  list: { ...page.content, gap: spacing.medium, flexGrow: 1 },
  dish: { ...page.divider, paddingTop: spacing.small },
  name: { ...typography.card, color: colors.ink },
  note: { ...page.note, textAlign: 'center' },
});
