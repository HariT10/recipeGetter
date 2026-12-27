import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { Icon } from '@/components/Controls';
import type { useFavourites } from '@/hooks/usePreferences';
import { favourites } from '@/repositories/preferences';
import { colors, sizes } from '@/theme/tokens';
import { showAlert } from '@/utils/dialogs';

export function FavouriteButton({ recipe, hearts }: {
  recipe: { id: number; name: string };
  hearts: ReturnType<typeof useFavourites>;
}) {
  const db = useSQLiteContext();
  const [busy, setBusy] = useState(false);
  const selected = hearts.data?.has(recipe.id) ?? false;
  const disabled = busy || !hearts.data || hearts.failed;

  async function toggle() {
    if (disabled) return;
    setBusy(true);
    try {
      await favourites.set(db, recipe.id, !selected);
      await hearts.retry();
    } catch {
      showAlert('Couldn’t update favourites', 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Pressable accessibilityRole="button"
      accessibilityLabel={selected ? `Remove ${recipe.name} from favourites` : `Add ${recipe.name} to favourites`}
      accessibilityState={{ selected, disabled }} disabled={disabled} onPress={toggle} style={styles.heart}>
      <Icon color={selected ? colors.primary : colors.muted} size={25}
        name={selected ? 'heart' : 'heart-outline'} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heart: { minWidth: sizes.touch, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center' },
});
