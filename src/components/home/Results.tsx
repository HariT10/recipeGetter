import { useState } from 'react';
import { Text, View } from 'react-native';

import { Action } from '@/components/Controls';
import { page } from '@/components/Page';
import type { Recommendation } from '@/domain/ingredientMatching';
import { recommendationKey, type Results } from '@/domain/recommendations';
import type { HomeData } from '@/hooks/useHomeData';

import { type CardActions, RecommendationCard } from './RecommendationCard';

function Cards({ items, data, title, actions, personalized }: {
  items: Recommendation[]; data: HomeData; title: string; actions: CardActions; personalized?: boolean;
}) {
  const [count, setCount] = useState(4);
  return (
    <View style={page.group}>
      <View style={page.wrap}>
        <Text accessibilityRole="header" style={page.title}>{title}</Text>
        {title !== 'Your surprise' && <Text style={page.note}>{items.length} found</Text>}
        {personalized && <Text style={page.note}>Personalized</Text>}
      </View>
      {items.slice(0, count).map((item) => (
        <RecommendationCard key={recommendationKey(item)} result={item} data={data} actions={actions} />
      ))}
      {items.length > count && (
        <Action label="Show more" variant="soft" onPress={() => setCount(count + 4)} />
      )}
    </View>
  );
}

export function HomeResults({ data, results, meals, surprise, categoryFiltered, ratings }: {
  data: HomeData;
  results: Results;
  meals: boolean;
  surprise: Recommendation | null | undefined;
  categoryFiltered: boolean;
  ratings: CardActions['ratings'];
}) {
  const actions: CardActions = {
    kind: meals ? 'meal' : 'dish', source: data.source, surprise: !!surprise, categoryFiltered, ratings,
  };
  if (results.missingCategoryIds.length) {
    const names = results.missingCategoryIds.map((id) => data.categories.get(id)).join(', ');
    return (
      <View style={page.card}>
        <Text style={page.label}>No recipes saved for {names}.</Text>
        <Text style={page.note}>Add a recipe or change the selected categories.</Text>
      </View>
    );
  }

  const noun = meals ? 'meals' : 'dishes';
  const showNear = surprise === undefined && results.nearMatches.length > 0;
  return (
    <>
      {ratings.failed && <Action label="Retry loading feedback" variant="text" onPress={ratings.retry} />}
      {surprise ? (
        <Cards title="Your surprise" items={[surprise]} data={data} actions={actions} />
      ) : results.eligible.length ? (
        <Cards title={meals ? 'Meal ideas' : 'Matching dishes'} items={results.eligible} data={data} actions={actions}
          personalized={results.personalized} />
      ) : (
        <View style={page.card}>
          <Text style={page.label} accessibilityLiveRegion="polite">
            {results.limited ? 'No match in the meals checked.' : `No matching ${noun}.`}
          </Text>
          <Text style={page.note}>
            {surprise === null && results.nearMatches.length
              ? `Tap ${meals ? 'Find Meals' : 'Find Recipes'} to see what’s missing.`
              : 'Try different ingredients or categories.'}
          </Text>
        </View>
      )}
      {showNear && <Cards title="Near matches" items={results.nearMatches} data={data} actions={actions} />}
    </>
  );
}
