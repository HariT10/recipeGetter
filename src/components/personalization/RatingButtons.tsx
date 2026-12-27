import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Controls';
import { type Rating, type RecommendationTarget, targetKey } from '@/domain/personalization';
import type { useRatings } from '@/hooks/usePreferences';
import { feedback } from '@/repositories/preferences';
import { colors, radius, sizes } from '@/theme/tokens';
import { showAlert } from '@/utils/dialogs';

export function RatingButtons({ target, ratings, name }: {
  target: RecommendationTarget;
  ratings: ReturnType<typeof useRatings>;
  name: string;
}) {
  const db = useSQLiteContext();
  const [busy, setBusy] = useState(false);
  const value = ratings.data?.get(targetKey(target))?.rating;
  const disabled = busy || !ratings.data || ratings.failed;

  async function rate(choice: Rating) {
    if (disabled) return;
    setBusy(true);
    try {
      await feedback.set(db, target, choice === value ? null : choice);
      await ratings.retry();
    } catch {
      showAlert('Couldn’t save feedback', 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.buttons}>
      {(['like', 'dislike'] as const).map((choice) => {
        const selected = value === choice;
        const verb = choice === 'like' ? 'Like' : 'Dislike';
        return (
          <Pressable key={choice} accessibilityRole="button"
            accessibilityLabel={selected ? `Remove ${choice} for ${name}` : `${verb} ${name}`}
            accessibilityState={{ selected, disabled }} disabled={disabled}
            onPress={() => rate(choice)} style={[styles.button, selected && styles.active]}>
            <Icon color={selected ? colors.primary : colors.muted} size={20}
              name={choice === 'like'
                ? selected ? 'thumb-up' : 'thumb-up-outline'
                : selected ? 'thumb-down' : 'thumb-down-outline'} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row' },
  button: {
    minWidth: sizes.touch, minHeight: sizes.touch, alignItems: 'center',
    justifyContent: 'center', borderRadius: radius.pill,
  },
  active: { backgroundColor: colors.secondary },
});
