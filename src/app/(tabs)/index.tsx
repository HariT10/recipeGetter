import { useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, Choice, Icon } from '@/components/Controls';
import { QuickSelect, Selector } from '@/components/home/HomeFilters';
import { HomeResults } from '@/components/home/Results';
import { LoadState, page } from '@/components/Page';
import { CookingProvider } from '@/components/personalization/CookButton';
import { recommend, recommendationKey, surpriseMe } from '@/domain/recommendations';
import { useFormScroll } from '@/hooks/useFormScroll';
import { useHomeData } from '@/hooks/useHomeData';
import { useHomePreferences } from '@/hooks/usePreferences';
import { colors, spacing } from '@/theme/tokens';

type Search = 'all' | { draw: number; previousKey?: string };

export default function HomeScreen() {
  const router = useRouter();
  const [quick, setQuick] = useState(false);
  const [meals, setMeals] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const [category, setCategory] = useState<number | null>(null);
  const [mealCategories, setMealCategories] = useState<number[] | null>(null);
  const [selection, setSelection] = useState<Search | null>();
  const { scroll, revealInput, measureViewport } = useFormScroll();
  const actionsY = useRef(0);
  const source = quick ? 'quick' : 'kitchen';
  const { data: loaded, failed, retry } = useHomeData(source);
  const data = loaded?.source === source ? loaded : null;
  // Undefined is the initial view. Explicit filter changes clear results until submitted.
  const search = selection === undefined ? (data?.stock.length && data.dishes.length ? 'all' : null) : selection;
  const categoryId = category !== null && data?.categories.has(category) ? category : null;
  const categoryIds = useMemo(() => data?.groups
    .filter((group) => mealCategories ? mealCategories.includes(group.id) : group.isDefault)
    .map((group) => group.id) ?? [], [data, mealCategories]);
  const needsCategory = meals && categoryIds.length === 0;
  // A category can disappear on another tab. Require a new submission before
  // broadening a dish filter or displaying a meal with fewer categories.
  const removedCategory = meals
    ? mealCategories !== null && categoryIds.length !== mealCategories.length
    : categoryId !== category;
  const submitted = search !== null && !needsCategory && !removedCategory;
  const { ratings, preferences } = useHomePreferences(submitted, search === 'all');
  const results = useMemo(() => {
    if (!submitted || !data) return null;
    return recommend({
      recipes: data.dishes,
      staples: data.staples,
      preferences,
      request: meals ? { type: 'meal', categoryIds } : { type: 'dish', categoryId },
      source: quick ? { type: 'quick', ingredientIds: picked } : { type: 'kitchen', inventory: data.stock },
    });
  }, [submitted, data, meals, categoryId, categoryIds, quick, picked, preferences]);

  // Keep the draw stable across renders, but recheck eligibility on every refreshed snapshot.
  const surprise = results && search && search !== 'all'
    ? surpriseMe(results, () => search.draw, search.previousKey) : undefined;

  function resetResults() {
    setSelection(null);
    Keyboard.dismiss();
  }

  function submit(random: boolean) {
    Keyboard.dismiss();
    if (!random && search === 'all' && submitted) ratings.retry();
    if (removedCategory) {
      if (meals) setMealCategories(categoryIds);
      else setCategory(categoryId);
    }
    setSelection(random
      ? { draw: Math.random(), previousKey: surprise ? recommendationKey(surprise) : undefined }
      : 'all');
    requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, actionsY.current - spacing.small) }));
  }

  return (
    <SafeAreaView style={page.screen} edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView style={page.width} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <CookingProvider onChange={(deducted) => {
          if (deducted && !quick) retry();
          ratings.retry();
        }}>
          <ScrollView ref={scroll} onLayout={measureViewport} contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            <View style={page.wrap}>
              <Icon name="pot-steam-outline" size={19} />
              <Text style={[page.label, { color: colors.primary }]}>RecipeGetter</Text>
            </View>
            <Text accessibilityRole="header" style={page.heading}>What are we cooking today?</Text>
            <View style={page.group}>
              <Text style={page.label}>Ingredients</Text>
              <Selector labels={['My Kitchen', 'Quick Select']} second={quick}
                onChange={(value) => { resetResults(); setQuick(value); }} />
            </View>
            {!data || failed ? (
              <LoadState failed={failed} retry={retry} message="Couldn’t load your kitchen and recipes. Please try again." />
            ) : !data.dishes.length ? (
              <View style={page.card}>
                <Icon name="book-open-page-variant-outline" size={32} />
                <Text style={page.title}>Save your first recipe</Text>
                <Text style={page.note}>Add a dish you like to get ideas from your own cookbook.</Text>
                <Action label="Add Recipe" icon="plus"
                  onPress={() => router.push('/recipe-form')} />
              </View>
            ) : (
              <>
                {quick ? (
                  <QuickSelect data={data} selected={picked.filter((id) => !data.enabled.has(id))}
                    onFocus={revealInput} onChange={(ids) => { setSelection(null); setPicked(ids); }} />
                ) : (
                  <Text style={page.note}>
                    {data.stock.length ? 'Using saved amounts and enabled staples.'
                      : 'Your inventory is empty. Only enabled staples are included.'}
                  </Text>
                )}
                <View style={page.group}>
                  <Text style={page.label}>What would you like?</Text>
                  <Selector labels={['Individual Dishes', 'Complete Meals']} second={meals}
                    onChange={(value) => { resetResults(); setMeals(value); }} />
                </View>
                {meals ? (
                  <View style={page.group}>
                    <Text style={page.note}>
                      {needsCategory ? 'Select at least one category.' : 'Choose one or more categories. One dish per category.'}
                    </Text>
                    <View style={page.wrap}>
                      {data.groups.map(({ id, name }) => (
                        <Choice key={id} label={name} selected={categoryIds.includes(id)} onPress={() => {
                          resetResults();
                          setMealCategories(categoryIds.includes(id)
                            ? categoryIds.filter((value) => value !== id) : [...categoryIds, id]);
                        }} />
                      ))}
                    </View>
                  </View>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}
                    keyboardShouldPersistTaps="handled">
                    <Choice label="All" selected={categoryId === null}
                      onPress={() => { resetResults(); setCategory(null); }} />
                    {data.groups.map(({ id, name }) => (
                      <Choice key={id} label={name} selected={categoryId === id}
                        onPress={() => { resetResults(); setCategory(id); }} />
                    ))}
                  </ScrollView>
                )}
                {removedCategory && (
                  <Text accessibilityRole="alert" style={page.note}>
                    A selected category was removed. Check your choices and search again.
                  </Text>
                )}
                <View style={page.row} onLayout={(event) => { actionsY.current = event.nativeEvent.layout.y; }}>
                  <View style={page.grow}>
                    <Action label={meals ? 'Find Meals' : 'Find Recipes'} disabled={needsCategory}
                      onPress={() => submit(false)} />
                  </View>
                  <View style={page.grow}>
                    <Action label={surprise ? 'Try Another' : 'Surprise Me'} variant="soft" disabled={needsCategory}
                      icon="shuffle" onPress={() => submit(true)} />
                  </View>
                </View>
                {results && <HomeResults results={results} data={data} meals={meals} surprise={surprise} ratings={ratings}
                  categoryFiltered={meals || categoryId !== null} />}
              </>
            )}
          </ScrollView>
        </CookingProvider>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { ...page.content, gap: spacing.compact },
  filters: { gap: spacing.small },
});
