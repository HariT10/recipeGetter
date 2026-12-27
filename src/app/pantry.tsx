import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Action, ErrorText, SuccessText } from '@/components/Controls';
import { IngredientNameField } from '@/components/IngredientNameField';
import { LoadState, Page, page } from '@/components/Page';
import { defaultStapleNames, type Staple, stapleNameError } from '@/domain/kitchen';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useFormScroll } from '@/hooks/useFormScroll';
import { usePantryData } from '@/hooks/useKitchenData';
import { pantryStaples } from '@/repositories/pantryStaples';
import { colors, sizes, spacing } from '@/theme/tokens';
import { showAlert } from '@/utils/dialogs';

export default function PantryScreen() {
  const db = useSQLiteContext();
  const { data, failed, retry } = usePantryData();
  const { scroll, revealInput, measureViewport } = useFormScroll();
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [success, setSuccess] = useState<string>();
  useDiscardGuard(!!name, busy);

  const staples = data?.staples ?? [];
  const defaults = staples.filter((staple) => defaultStapleNames.includes(staple.name));
  const custom = staples.filter((staple) => !defaultStapleNames.includes(staple.name));
  const error = stapleNameError(name, staples);

  function clearFeedback() {
    setSuccess(undefined);
    setFailure(undefined);
  }

  async function save(write: () => Promise<boolean>, message: string) {
    if (busy) return;
    Keyboard.dismiss();
    clearFeedback();
    setBusy(true);
    try {
      if (await write()) setSuccess(message);
      else setFailure('This staple has changed. Check the list and try again.');
      await retry();
    } catch {
      setFailure('Couldn’t save your pantry changes. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function add() {
    clearFeedback();
    setSubmitted(true);
    if (error) return;
    void save(async () => {
      await pantryStaples.addByName(db, name);
      setName('');
      setSubmitted(false);
      return true;
    }, 'Staple added and enabled.');
  }

  function toggle(item: Staple) {
    void save(
      () => pantryStaples.update(db, { ingredientId: item.ingredientId, enabled: !item.enabled }),
      item.enabled ? 'Staple disabled.' : 'Staple enabled.',
    );
  }

  function confirmRemoval(item: Staple) {
    showAlert('Remove staple?', `Remove “${item.name}” from pantry staples? Your inventory and recipes will stay the same.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive',
        onPress: () => save(() => pantryStaples.remove(db, item.ingredientId), 'Staple removed.'),
      },
    ]);
  }

  return (
    <Page title="Pantry Staples" fallback="/kitchen">
      {!data || failed ? (
        <LoadState failed={failed} retry={retry} message="Couldn’t load your pantry staples. Please try again." />
      ) : (
        <ScrollView ref={scroll} onLayout={measureViewport} contentContainerStyle={page.content}
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <Text style={page.note}>
            Turn on ingredients you usually have on hand. Changing a staple leaves your inventory quantities untouched.
          </Text>
          <View style={page.group}>
            <Text style={page.label}>New staple</Text>
            <IngredientNameField label="Staple name" items={data.items} value={name} disabled={busy}
              error={submitted ? error : undefined} onFocus={revealInput}
              onChange={(value) => { clearFeedback(); setName(value); }} />
            <Action label="Add Staple" icon="plus" disabled={busy} onPress={add} />
          </View>
          <StapleGroup title="Custom staples" rows={custom} busy={busy} toggle={toggle} remove={confirmRemoval} />
          <StapleGroup title="Default staples and spices" rows={defaults} busy={busy} toggle={toggle} />
        </ScrollView>
      )}
      {(success || failure) && (
        <View style={[page.footer, page.divider]}>
          <ErrorText message={failure} />
          <SuccessText message={success} />
        </View>
      )}
    </Page>
  );
}

function StapleGroup({ title, rows, busy, toggle, remove }: {
  title: string;
  rows: Staple[];
  busy: boolean;
  toggle: (item: Staple) => void;
  remove?: (item: Staple) => void;
}) {
  return (
    <View style={page.group}>
      <Text accessibilityRole="header" style={page.title}>{title}</Text>
      {!rows.length ? (
        <Text style={page.note}>{remove ? 'Add your own everyday ingredients above.' : 'No default staples saved.'}</Text>
      ) : (
        <View style={[page.card, styles.group]}>
          {rows.map((item, index) => (
            <View key={item.ingredientId} style={[page.row, styles.row, index > 0 && page.divider]}>
              <Pressable accessibilityRole="switch" accessibilityLabel={item.name}
                accessibilityState={{ checked: item.enabled, disabled: busy }}
                onPress={() => toggle(item)} disabled={busy} style={[page.grow, page.row, styles.toggle]}>
                <Text style={[page.label, page.grow]}>{item.name}</Text>
                <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Switch value={item.enabled} disabled={busy} trackColor={{ true: colors.primary }} />
                </View>
              </Pressable>
              {remove && (
                <Action label={`Remove staple ${item.name}`} iconOnly variant="delete" disabled={busy}
                  icon="trash-can-outline" onPress={() => remove(item)} />
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 0, paddingVertical: spacing.tiny },
  row: { paddingVertical: spacing.tiny },
  toggle: { minHeight: sizes.touch },
});
