import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, CategoryTag, Choice, Field, Icon } from '@/components/Controls';
import { DemoControls } from '@/components/Demo';
import { LoadState, page } from '@/components/Page';
import { RecipePhoto } from '@/components/recipes/RecipePhoto';
import { FavouriteButton } from '@/components/personalization/FavouriteButton';
import { filterRecipes } from '@/domain/recipeForm';
import { useFavourites } from '@/hooks/usePreferences';
import { useRecipeLibrary } from '@/hooks/useRecipeData';
import { colors, radius, spacing, typography } from '@/theme/tokens';

export default function RecipesScreen() {
  const router = useRouter();
  const { data, failed, retry } = useRecipeLibrary();
  const hearts = useFavourites();
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const categoryId = data?.groups.some(({ id }) => id === selected) ? selected : null;
  const cards = filterRecipes(data?.cards ?? [], query, categoryId)
    .filter((card) => !favouritesOnly || hearts.data?.has(card.id));
  const names = new Map(data?.groups.map(({ id, name }) => [id, name]));
  const filtered = !!query.trim() || categoryId !== null || favouritesOnly;
  const noFavourites = favouritesOnly && !hearts.data?.size;

  return (
    <SafeAreaView style={page.screen} edges={['top', 'left', 'right']}>
      <View style={page.width}>
        <View style={styles.header}>
          <View style={[page.row, styles.headingRow]}>
            <Text accessibilityRole="header" style={page.heading}>My Recipes</Text>
            <View style={styles.links}>
              <Action label="History" variant="text" onPress={() => router.push('/history')} />
              <Action label="Categories" variant="text" onPress={() => router.push('/categories')} />
            </View>
          </View>
          {DemoControls && <DemoControls />}
          <Field
            label="Search recipes"
            value={query}
            placeholder="Search recipes"
            onChangeText={setQuery}
            returnKeyType="search"
            autoCorrect={false}
            leading="magnify"
            trailing={query ? (
              <Action label="Clear search" iconOnly variant="text" onPress={() => setQuery('')}
                icon="close-circle" />
            ) : null}
          />
        </View>
        <View>
          <ScrollView
            horizontal showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled" contentContainerStyle={styles.filters}
          >
            <Choice label="All" selected={categoryId === null && !favouritesOnly}
              onPress={() => { setSelected(null); setFavouritesOnly(false); }} />
            <Choice label="Favourites" selected={favouritesOnly} disabled={!hearts.data || hearts.failed}
              onPress={() => setFavouritesOnly(!favouritesOnly)} />
            {data?.groups.map(({ id, name }) => (
              <Choice key={id} label={name} selected={id === categoryId} onPress={() => setSelected(id)} />
            ))}
          </ScrollView>
        </View>
        {hearts.failed && <Action label="Retry loading favourites" variant="text" onPress={hearts.retry} />}
        {!data || failed ? <LoadState failed={failed} retry={retry} /> : (
          <FlatList
            data={cards}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={({ id }) => String(id)}
            renderItem={({ item }) => (
              <View style={[page.card, page.row]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name}, ${names.get(item.categoryId)}, ${ingredientCount(item.ingredientCount)}`}
                  onPress={() => router.push({ pathname: '/recipe/[id]', params: { id: item.id } })}
                  style={({ pressed }) => [page.grow, page.row, pressed && styles.pressed]}
                >
                  <RecipePhoto id={item.id} category={names.get(item.categoryId)} />
                  <View style={[page.grow, page.group]}>
                    <Text style={styles.name}>{item.name}</Text>
                    <View style={page.wrap}>
                      <CategoryTag name={names.get(item.categoryId) ?? ''} />
                      <Text style={page.note}>{ingredientCount(item.ingredientCount)}</Text>
                    </View>
                  </View>
                  <Icon name="chevron-right" color={colors.muted} size={19} />
                </Pressable>
                <FavouriteButton recipe={item} hearts={hearts} />
              </View>
            )}
            ListEmptyComponent={
              <View style={page.center}>
                <View style={styles.emblem}>
                  <Icon name={filtered
                    ? 'magnify'
                    : 'book-open-page-variant-outline'} size={42} />
                  {!filtered && (
                    <View style={styles.bookmark}>
                      <Icon name="plus" color={colors.ink} size={18} />
                    </View>
                  )}
                </View>
                <Text style={[page.title, styles.centered]}>
                  {noFavourites ? 'No favourites yet' : filtered ? 'No matching recipes' : 'Start your cookbook'}
                </Text>
                <Text style={styles.description}>
                  {noFavourites ? 'Tap a heart to save a favourite.'
                    : filtered ? 'Try another name or category.' : 'Add a dish you love and keep its ingredients and instructions here.'}
                </Text>
                {filtered && (
                  <Action label="Clear filters" variant="soft"
                    onPress={() => { setQuery(''); setSelected(null); setFavouritesOnly(false); }} />
                )}
              </View>
            }
          />
        )}
        <View style={page.footer}>
          <Action label="Add Recipe" icon="plus" onPress={() => {
            setQuery('');
            setSelected(null);
            setFavouritesOnly(false);
            router.push('/recipe-form');
          }} />
        </View>
      </View>
    </SafeAreaView>
  );
}

function ingredientCount(count: number) {
  return `${count} ingredient${count === 1 ? '' : 's'}`;
}

const styles = StyleSheet.create({
  headingRow: { flexWrap: 'wrap' },
  links: { ...page.wrap, gap: spacing.medium },
  header: { paddingHorizontal: spacing.page, paddingTop: spacing.small, gap: spacing.small },
  filters: { paddingHorizontal: spacing.page, paddingVertical: spacing.compact, gap: spacing.small },
  list: { flexGrow: 1, paddingHorizontal: spacing.page, gap: spacing.compact },
  name: { ...typography.card, color: colors.ink },
  pressed: { opacity: 0.65 },
  centered: { textAlign: 'center' },
  description: { ...typography.body, textAlign: 'center', color: colors.muted, maxWidth: 290 },
  emblem: {
    width: 88, height: 88, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.secondary, borderRadius: radius.pill,
  },
  bookmark: {
    position: 'absolute', right: 0, bottom: 0, backgroundColor: colors.accent,
    width: 30, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
  },
});
