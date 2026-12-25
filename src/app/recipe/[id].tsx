import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, CategoryTag, ErrorText, Icon } from '@/components/Controls';
import { LoadState, Page, page } from '@/components/Page';
import { CookButton, CookingProvider } from '@/components/personalization/CookButton';
import { RecipePhoto } from '@/components/recipes/RecipePhoto';
import { FavouriteButton } from '@/components/personalization/FavouriteButton';
import { useFavourites } from '@/hooks/usePreferences';
import { useRecipeData } from '@/hooks/useRecipeData';
import { recipes } from '@/repositories/recipes';
import { colors, sizes, spacing, typography } from '@/theme/tokens';

export default function RecipeDetails() {
  const db = useSQLiteContext();
  const router = useRouter();
  const { id, source, surprise, filtered } = useLocalSearchParams<{
    id: string; source?: string; surprise?: string; filtered?: string;
  }>();
  const fromHome = source === 'kitchen' || source === 'quick';
  const hearts = useFavourites();
  const { data, failed, retry } = useRecipeData(id);
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const allowBack = usePreventRemove(deleting);

  if (!data?.recipe || failed) {
    return (
      <Page title="Recipe">
        <LoadState failed={failed} retry={retry} missing={!!data && !data.recipe} />
      </Page>
    );
  }
  const { recipe, category, initial } = data;

  async function remove() {
    setDeleting(true);
    try {
      await recipes.remove(db, Number(id));
      setDeleting(false);
      allowBack();
      if (router.canGoBack()) router.back();
      else router.replace('/recipes');
    } catch {
      setError('Couldn’t delete this recipe. Please try again.');
      setDeleting(false);
    }
  }

  return (
    <Page
      title="Recipe"
      action={
        <Action variant="text" label="Edit" icon="pencil-outline"
          disabled={deleting} onPress={() => router.push({ pathname: '/recipe-form', params: { id } })} />
      }
    >
      <CookingProvider>
        <ScrollView contentContainerStyle={page.content}>
          <View style={page.group}>
            <RecipePhoto id={recipe.id} category={category?.name} large />
            {category && <CategoryTag name={category.name} />}
            <View style={page.row}>
              <Text accessibilityRole="header" style={page.heading}>{recipe.name}</Text>
              <FavouriteButton recipe={recipe} hearts={hearts} />
            </View>
            {hearts.failed && <Action label="Retry loading favourites" variant="text" onPress={hearts.retry} />}
          </View>
          <View style={page.group}>
            <Text accessibilityRole="header" style={page.title}>Ingredients</Text>
            <View style={page.card}>
              {initial.lines.map((line, index) => (
                <View key={line.key} style={[page.row, index > 0 && styles.separated]}>
                  <Text style={styles.ingredient}>{line.name}</Text>
                  <Text style={styles.amount}>{line.amount ? line.amount + ' ' : ''}{line.unit}</Text>
                </View>
              ))}
            </View>
          </View>
          {!!recipe.instructions && (
            <View style={page.card}>
              <Pressable
                accessibilityRole="button" accessibilityLabel="How to Make"
                accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
                style={[page.row, styles.disclosure]}
              >
                <Text style={[page.title, page.grow]}>How to Make</Text>
                <Icon name={expanded
                  ? 'chevron-up'
                  : 'chevron-down'} />
              </Pressable>
              {expanded && <Text selectable style={styles.instructions}>{recipe.instructions}</Text>}
            </View>
          )}
          <CookButton name={recipe.name} input={{
            kind: 'dish', recipeIds: [recipe.id], source: fromHome ? source : 'recipe',
            surprise: fromHome && surprise === '1', categoryFiltered: fromHome && filtered === '1',
          }} />
          <ErrorText message={error} />
          <Action
            variant="delete" label="Delete Recipe" disabled={deleting}
            icon="trash-can-outline"
            onPress={() => {
              const message = `“${recipe.name}” will be permanently deleted.`;
              if (Platform.OS === 'web') {
                if (window.confirm(message)) void remove();
                return;
              }
              Alert.alert('Delete recipe?', message, [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: remove },
              ]);
            }}
          />
        </ScrollView>
      </CookingProvider>
    </Page>
  );
}

const styles = StyleSheet.create({
  ingredient: { ...typography.body, textTransform: 'capitalize', color: colors.ink, flex: 1 },
  amount: { ...typography.label, color: colors.primary, flexShrink: 1, textAlign: 'right' },
  separated: { ...page.divider, paddingTop: spacing.small },
  disclosure: { minHeight: sizes.touch },
  instructions: { ...typography.body, color: colors.ink },
});
