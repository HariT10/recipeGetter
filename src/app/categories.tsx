import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, Field, Icon } from '@/components/Controls';
import { LoadState, Page, page } from '@/components/Page';
import type { Category } from '@/domain/models';
import { categoryNameError } from '@/domain/recipeForm';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useFormScroll } from '@/hooks/useFormScroll';
import { useRecipeLibrary } from '@/hooks/useRecipeData';
import { categories } from '@/repositories/categories';
import { colors, spacing } from '@/theme/tokens';
import { showAlert } from '@/utils/dialogs';

export default function CategoriesScreen() {
  const db = useSQLiteContext();
  const { data, failed, retry } = useRecipeLibrary();
  const { scroll, revealInput, measureViewport } = useFormScroll();
  const [editing, setEditing] = useState<Category>();
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const dirty = name !== (editing?.name ?? '');
  useDiscardGuard(dirty, busy);

  function start(category?: Category) {
    setName(category?.name ?? '');
    setEditing(category);
    setError(undefined);
    if (category) scroll.current?.scrollTo({ y: 0 });
  }

  function edit(category?: Category) {
    if (!dirty) return start(category);
    showAlert('Discard changes?', 'Your category name hasn’t been saved.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => start(category) },
    ]);
  }

  async function save() {
    if (!data || busy) return;
    const issue = categoryNameError(name, data.groups, editing?.id);
    if (issue) return setError(issue);
    Keyboard.dismiss();
    setBusy(true);
    try {
      if (editing) {
        if (!await categories.rename(db, editing.id, name)) {
          setError('This category can’t be renamed.');
          return;
        }
      } else {
        await categories.create(db, name);
      }
      start();
      retry();
    } catch {
      setError('Couldn’t save this category. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(category: Category, count: number) {
    if (count > 0) {
      showAlert('Category in use', `Move ${count === 1 ? 'the recipe' : `all ${count} recipes`} in “${category.name}” to another category before deleting it.`);
      return;
    }
    showAlert('Delete category?', `Remove “${category.name}” from your categories?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            if (await categories.remove(db, category.id)) retry();
            else showAlert('This category can’t be deleted.');
          } catch {
            showAlert('Couldn’t delete category', 'Check that no recipes use it and try again.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  return (
    <Page title="Categories">
      {!data || failed ? <LoadState failed={failed} retry={retry} /> : (
        <ScrollView ref={scroll} onLayout={measureViewport}
          keyboardShouldPersistTaps="handled" contentContainerStyle={page.content}>
          <View style={page.group}>
            <Text style={page.label}>{editing ? 'Rename category' : 'New category'}</Text>
            <Field
              key={editing?.id ?? 'new'}
              label="Category name" placeholder="e.g. Breakfast" onFocus={revealInput}
              autoFocus={!!editing} value={name} error={error} editable={!busy}
              onChangeText={(value) => { setName(value); setError(undefined); }}
              onSubmitEditing={save} returnKeyType="done"
            />
            <Action label={editing ? 'Save category' : 'Add category'} onPress={save} disabled={busy} />
            {editing && <Action label="Cancel rename" variant="text" onPress={() => edit()} disabled={busy} />}
          </View>
          <View style={page.group}>
            <Text accessibilityRole="header" style={page.title}>Custom categories</Text>
            {!data.groups.some((group) => !group.isDefault) && (
              <Text style={page.note}>Add a category above to group recipes your way.</Text>
            )}
            {data.groups.filter((group) => !group.isDefault).map((group) => {
              const count = data.counts.get(group.id) ?? 0;
              return (
                <View key={group.id} style={[page.card, page.row]}>
                  <View style={page.grow}>
                    <Text style={page.label}>{group.name}</Text>
                    <Text style={page.note}>{count} {count === 1 ? 'recipe' : 'recipes'}</Text>
                  </View>
                  <Action variant="text" iconOnly label={`Rename ${group.name}`} disabled={busy}
                    icon="pencil-outline" onPress={() => edit(group)} />
                  <Action variant="delete" iconOnly label={`Delete ${group.name}`}
                    disabled={busy || editing?.id === group.id}
                    icon="trash-can-outline" onPress={() => confirmDelete(group, count)} />
                </View>
              );
            })}
          </View>
          <View style={page.group}>
            <Text accessibilityRole="header" style={page.title}>Default categories</Text>
            <Text style={page.note}>These categories are built in and always available.</Text>
            <View style={page.card}>
              {data.groups.filter((group) => group.isDefault).map((group) => (
                <View key={group.id} style={styles.locked}>
                  <Icon name="lock-outline" size={17} color={colors.muted} />
                  <Text style={page.label}>{group.name}</Text>
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  locked: { flexDirection: 'row', alignItems: 'center', gap: spacing.small, paddingVertical: spacing.tiny },
});
