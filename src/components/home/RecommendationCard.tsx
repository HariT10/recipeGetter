import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/Controls';
import { page } from '@/components/Page';
import { CookButton } from '@/components/personalization/CookButton';
import { RatingButtons } from '@/components/personalization/RatingButtons';
import { RecipePhoto } from '@/components/recipes/RecipePhoto';
import type { IngredientCheck, Recommendation } from '@/domain/ingredientMatching';
import type { CookingInput } from '@/domain/personalization';
import type { HomeData } from '@/hooks/useHomeData';
import type { useRatings } from '@/hooks/usePreferences';
import { colors, sizes, spacing, typography } from '@/theme/tokens';

const labels = {
  READY: 'Ready to cook',
  CHECK_QUANTITIES: 'Check amounts',
  NEAR_MATCH: 'Missing ingredients or amounts',
};

function describe(check: IngredientCheck, name: string) {
  if (!check.required) return (check.state === 'MISSING' ? 'Missing ' : '') + name + ' · ' + check.unit;
  const needed = `${check.required} ${check.unit}`;
  switch (check.state) {
    case 'VERIFIED': return `${name} · ${needed} available`;
    case 'MISSING': return `Missing ${name} · need ${needed}`;
    case 'INSUFFICIENT': return `${name} · short by ${check.shortfall} ${check.unit}`;
    case 'UNKNOWN': return `Check ${name} · need ${needed}`;
    case 'INCOMPATIBLE': return `Check ${name} · need ${needed}, saved in ${check.stockUnit}`;
  }
}

export type CardActions = Omit<CookingInput, 'recipeIds'> & { ratings: ReturnType<typeof useRatings> };

export function RecommendationCard({ result, data, actions }: {
  result: Recommendation;
  data: Pick<HomeData, 'categories' | 'ingredients'>;
  actions: CardActions;
}) {
  const router = useRouter();
  const { fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const { checks, status, dishes } = result;
  const { ratings, ...context } = actions;
  const input = { ...context, recipeIds: dishes.map((dish) => dish.id) };
  const name = dishes.map((dish) => dish.name).join(' + ');
  const issues = [
    ...checks.filter((item) => item.state === 'MISSING' || item.state === 'INSUFFICIENT'),
    ...checks.filter((item) => item.state === 'UNKNOWN' || item.state === 'INCOMPATIBLE'),
  ];
  const verified = checks.length - issues.length;
  const visible = expanded ? checks : issues.slice(0, 3);
  const summary = issues.length > 3 ? `Show all ${checks.length} amounts`
    : verified === checks.length ? 'You have everything!' : `${verified} of ${checks.length} amounts verified`;
  const color = status === 'READY' ? colors.primary : status === 'NEAR_MATCH' ? colors.danger : colors.ink;
  const icon = status === 'READY' ? 'check-circle' as const
    : status === 'NEAR_MATCH' ? 'minus-circle-outline' as const
    : 'help-circle-outline' as const;

  return (
    <View style={[page.card, styles.card]}>
      <View style={styles.status}>
        <Icon name={icon} size={20} color={color} />
        <Text style={[page.label, { color, flexShrink: 1 }]}>{labels[status]}</Text>
      </View>
      {dishes.map((dish, index) => {
        const category = data.categories.get(dish.categoryId);
        return (
          <Pressable key={dish.id}
            accessibilityRole="button" accessibilityLabel={`${dish.name}, ${category}`}
            accessibilityHint="Open recipe"
            onPress={() => router.push({ pathname: '/recipe/[id]', params: {
              id: dish.id, source: context.source, surprise: Number(context.surprise),
              filtered: Number(context.categoryFiltered),
            } })}
            style={({ pressed }) => [
              page.row, styles.dish, index > 0 && styles.divider, pressed && styles.pressed,
            ]}>
            <RecipePhoto id={dish.id} category={category} />
            <View style={page.grow}>
              <Text style={page.note}>{category}</Text>
              <Text style={styles.name}>{dish.name}</Text>
              <Text style={styles.summary}>View Recipe</Text>
            </View>
            <Icon name="chevron-right" color={colors.muted} size={19} />
          </Pressable>
        );
      })}
      <View style={[page.group, styles.divider]}>
        {visible.map((check) => (
          <Text key={`${check.ingredientId}-${check.unit}`}
            style={[page.note, (check.state === 'MISSING' || check.state === 'INSUFFICIENT') && styles.short]}>
            {describe(check, data.ingredients.get(check.ingredientId) ?? 'ingredient')}
          </Text>
        ))}
        {(verified > 0 || issues.length > 3) && (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
            accessibilityHint="Show or hide ingredient amounts"
            onPress={() => setExpanded(!expanded)} style={[page.row, styles.more]}>
            <Text style={styles.summary}>
              {expanded ? 'Show less' : summary}
            </Text>
            <Icon size={17} name={expanded
              ? 'chevron-up'
              : 'chevron-down'} />
          </Pressable>
        )}
      </View>
      <View style={[page.row, styles.actions]}>
        <View style={[styles.cook, { minWidth: Math.round(168 * Math.min(fontScale, 2)) }]}>
          <CookButton input={input} name={name} />
        </View>
        <RatingButtons target={input} ratings={ratings} name={name} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.tiny, paddingVertical: spacing.small },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.small },
  dish: { minHeight: sizes.touch },
  name: { ...typography.card, color: colors.ink },
  divider: { ...page.divider, paddingTop: spacing.small },
  pressed: { opacity: 0.65 },
  short: { color: colors.danger },
  actions: { flexWrap: 'wrap' },
  cook: { flexGrow: 1, flexShrink: 1, maxWidth: '100%' },
  more: { minHeight: sizes.touch, marginVertical: -spacing.tiny },
  summary: { ...typography.note, fontWeight: '600', color: colors.primary, flexShrink: 1 },
});
