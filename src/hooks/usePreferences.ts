import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useMemo } from 'react';

import { createPreferenceRanker } from '@/domain/ml/ranking';
import { type Feedback, targetKey } from '@/domain/personalization';
import { cookingHistory } from '@/repositories/cookingHistory';
import { favourites, feedback } from '@/repositories/preferences';

import { useFocusedData } from './useFocusedData';

export function useFavourites() {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => {
    const rows = await favourites.list(db);
    return new Set(rows.map((row) => row.recipeId));
  }, [db]));
}

export function useRatings() {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => indexRatings(await feedback.list(db)), [db]));
}

function indexRatings(rows: Feedback[]) {
  return new Map(rows.map((row) => [targetKey(row), row]));
}

// Use one feedback read for both the buttons and the models. Surprise Me needs
// only the buttons. A history read failure still permits rating a suggestion.
export function useHomePreferences(submitted: boolean, ranked: boolean) {
  const db = useSQLiteContext();
  const prepare = useMemo(() => createPreferenceRanker(), []);
  const { data, failed, retry } = useFocusedData(useCallback(async () => {
    if (!submitted) return null;
    const [rows, history] = await Promise.all([
      feedback.list(db), ranked ? cookingHistory.list(db).catch(() => null) : null,
    ]);
    return {
      ratings: indexRatings(rows),
      preferences: history ? prepare(history, rows, Date.now()) : undefined,
    };
  }, [db, prepare, submitted, ranked]), { discardStale: true });

  return {
    ratings: { data: data?.ratings ?? null, failed, retry },
    preferences: ranked && !failed ? data?.preferences : undefined,
  };
}
