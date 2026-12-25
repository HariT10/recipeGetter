import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Action } from '@/components/Controls';
import { LoadState, page } from '@/components/Page';
import { useFocusedData } from '@/hooks/useFocusedData';
import { useRatings } from '@/hooks/usePreferences';
import { recipes } from '@/repositories/recipes';

import { RatingButtons } from './RatingButtons';

// A combination can fall outside the shortlist or stop matching after an edit.
// Keep its feedback reachable without running another recommendation search.
export function FeedbackReview() {
  const ratings = useRatings();
  const [open, setOpen] = useState(false);
  if (ratings.failed) return <Action label="Retry loading feedback" variant="text" onPress={ratings.retry} />;
  if (!ratings.data?.size && !open) return null;
  return (
    <View style={page.group}>
      <Action label={open ? 'Hide feedback' : 'Review feedback'} variant="text"
        icon={open ? 'chevron-up' : 'chevron-down'}
        onPress={() => setOpen(!open)} />
      {open && <SavedRatings ratings={ratings} />}
    </View>
  );
}

function SavedRatings({ ratings }: { ratings: ReturnType<typeof useRatings> }) {
  const db = useSQLiteContext();
  const { data, failed, retry } = useFocusedData(useCallback(async () => {
    const rows = await recipes.list(db);
    return new Map(rows.map(({ id, name }) => [id, name]));
  }, [db]));
  if (!data || failed) return <LoadState failed={failed} retry={retry} />;
  if (!ratings.data?.size) return <Text style={page.note}>No saved feedback.</Text>;
  return (
    <>
      <Text style={page.note}>Tap the selected thumb to clear a rating, or the other thumb to change it.</Text>
      {[...ratings.data].map(([key, item]) => {
        const name = item.recipeIds.map((id) => data.get(id)).join(' + ');
        return (
          <View key={key} style={[page.card, page.row]}>
            <View style={page.grow}>
              <Text style={page.note}>{item.kind === 'meal' ? 'Meal' : 'Dish'}</Text>
              <Text style={page.label}>{name}</Text>
            </View>
            <RatingButtons name={name} target={item} ratings={ratings} />
          </View>
        );
      })}
    </>
  );
}
