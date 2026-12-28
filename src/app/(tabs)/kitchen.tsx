import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import {
  FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, ErrorText, Field, Icon, SuccessText } from '@/components/Controls';
import { LoadState, page } from '@/components/Page';
import { describeStock, filterStock, type Stock } from '@/domain/kitchen';
import { useInventoryData } from '@/hooks/useKitchenData';
import { inventory } from '@/repositories/inventory';
import { colors, radius, sizes, spacing, typography } from '@/theme/tokens';
import { showAlert } from '@/utils/dialogs';

export default function KitchenScreen() {
  const router = useRouter();
  const db = useSQLiteContext();
  const { fontScale } = useWindowDimensions();
  const { data, failed, retry } = useInventoryData();
  const { saved } = useLocalSearchParams<{ saved?: string }>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const stock = data?.stock ?? [];
  const visible = filterStock(stock, query);

  useFocusEffect(useCallback(() => {
    if (saved === 'added' || saved === 'updated') {
      setQuery('');
      setSuccess(saved === 'added' ? 'Ingredient added.' : 'Ingredient updated.');
      router.setParams({ saved: undefined });
    }
  }, [router, saved]));

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(undefined), 4000);
    return () => clearTimeout(timer);
  }, [success]);

  function clearFeedback() {
    setError(undefined);
    setSuccess(undefined);
  }

  function openForm(item?: Stock) {
    clearFeedback();
    Keyboard.dismiss();
    router.push({ pathname: '/inventory-form', params: item ? { id: item.ingredientId } : {} });
  }

  async function adjust(item: Stock, direction: 1 | -1) {
    clearFeedback();
    setBusy(true);
    try {
      if (!await inventory.adjust(db, item.ingredientId, direction)) setError('Check this ingredient’s quantity.');
      await retry();
    } catch {
      setError('Couldn’t update the quantity. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function confirmRemoval(item: Stock) {
    clearFeedback();
    const message = `Remove “${item.name}” from My Kitchen? Your recipes and pantry staples will stay the same.`;
    async function remove() {
      setBusy(true);
      try {
        const removed = await inventory.remove(db, item.ingredientId);
        await retry();
        if (removed) setSuccess('Ingredient removed.');
        else setError('This ingredient was already removed.');
      } catch {
        setError('Couldn’t remove this ingredient. Please try again.');
      } finally {
        setBusy(false);
      }
    }
    showAlert('Remove ingredient?', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: remove },
    ]);
  }

  return (
    <SafeAreaView style={page.screen} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={page.width} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <View style={[page.row, styles.wrap]}>
            <Text accessibilityRole="header" style={page.heading}>My Kitchen</Text>
            <Action label="Pantry Staples" variant="text" disabled={busy}
              icon="cupboard-outline"
              onPress={() => { clearFeedback(); Keyboard.dismiss(); router.push('/pantry'); }} />
          </View>
          <Field
            label="Search ingredients" placeholder="Search ingredients" value={query}
            autoCorrect={false} returnKeyType="search"
            leading="magnify"
            onChangeText={(value) => { clearFeedback(); setQuery(value); }}
            trailing={query ? (
              <Action label="Clear search" iconOnly variant="text" onPress={() => setQuery('')}
                icon="close-circle" />
            ) : null}
          />
          {data && !failed && (
            <Text style={page.note} accessibilityLiveRegion="polite">
              {query.trim() ? `${visible.length} of ` : ''}{stock.length} {stock.length === 1 ? 'ingredient' : 'ingredients'}
            </Text>
          )}
        </View>
        {!data || failed ? (
          <LoadState failed={failed} retry={retry} message="Couldn’t load your inventory. Please try again." />
        ) : (
          <FlatList
            data={visible} keyExtractor={(item) => String(item.ingredientId)}
            contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            renderItem={({ item }) => (
              <View style={[page.card, page.row, styles.stock]}>
                <Pressable
                  accessibilityRole="button" accessibilityLabel={`Edit ${item.name}, ${describeStock(item)}`}
                  disabled={busy} accessibilityState={{ disabled: busy }}
                  style={({ pressed }) => [
                    page.row, styles.edit, { minWidth: Math.round(160 * Math.min(fontScale, 2)) }, pressed && styles.pressed,
                  ]}
                  onPress={() => openForm(item)}
                >
                  <Text style={styles.ingredient}>{item.name}</Text>
                  <Text style={[item.quantity === null ? page.note : styles.amount, styles.right, item.quantity === 0 && styles.emptyStock]}>
                    {item.quantity === 0 ? `Out of stock · ${describeStock(item)}` : describeStock(item)}
                  </Text>
                </Pressable>
                <View style={styles.controls}>
                  {item.quantity !== null && (
                    <View style={styles.adjust}>
                      <Action variant="text" iconOnly label={`Decrease ${item.name}`} disabled={busy || !item.quantity}
                        icon="minus-circle-outline" onPress={() => adjust(item, -1)} />
                      <Action variant="text" iconOnly label={`Increase ${item.name}`} disabled={busy}
                        icon="plus-circle-outline" onPress={() => adjust(item, 1)} />
                    </View>
                  )}
                  <Action variant="delete" iconOnly label={`Remove ${item.name}`} disabled={busy}
                    icon="trash-can-outline" onPress={() => confirmRemoval(item)} />
                </View>
              </View>
            )}
            ListEmptyComponent={
              <View style={[page.center, styles.empty]}>
                <View style={styles.symbol}>
                  <Icon name={query.trim() ? 'magnify'
                    : 'carrot'} size={40} />
                </View>
                <Text style={[page.title, styles.center]}>
                  {query.trim() ? 'No matching ingredients' : 'What’s in your kitchen?'}
                </Text>
                <Text style={[page.note, styles.center]}>
                  {query.trim() ? 'Try another ingredient name.' : 'Add what you have on hand. You can fill in amounts later.'}
                </Text>
                {!!query.trim() && (
                  <Action label="Show all ingredients" variant="soft" onPress={() => setQuery('')} />
                )}
              </View>
            }
          />
        )}
        <View style={page.footer}>
          {(error || success) && (
            <View style={page.row}>
              <View style={page.grow}>
                <ErrorText message={error} />
                <SuccessText message={success} />
              </View>
              <Action label="Dismiss message" iconOnly variant="text" icon="close" onPress={clearFeedback} />
            </View>
          )}
          <Action label="Add Ingredient" disabled={busy} icon="plus"
            onPress={() => openForm()} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.page, paddingVertical: spacing.small, gap: spacing.small },
  wrap: { flexWrap: 'wrap' },
  list: { flexGrow: 1, paddingBottom: spacing.small, paddingHorizontal: spacing.page, gap: spacing.compact },
  stock: { paddingVertical: 0, paddingRight: spacing.tiny, gap: 0, flexWrap: 'wrap' },
  edit: { paddingVertical: spacing.small, minHeight: sizes.touch, flexWrap: 'wrap', flexGrow: 1, flexShrink: 1, maxWidth: '100%' },
  right: { textAlign: 'right', flexShrink: 1, marginLeft: 'auto' },
  controls: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' },
  adjust: { flexDirection: 'row' },
  pressed: { opacity: 0.65 },
  ingredient: { ...typography.card, color: colors.ink, textTransform: 'capitalize', flexShrink: 1 },
  emptyStock: { color: colors.danger },
  amount: { ...typography.label, color: colors.primary },
  center: { textAlign: 'center' },
  empty: { flexBasis: 'auto', flexShrink: 0 },
  symbol: {
    backgroundColor: colors.secondary, width: 88, height: 88,
    borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
  },
});
