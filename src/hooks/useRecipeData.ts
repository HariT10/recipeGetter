import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';

import { makeDraft } from '@/domain/recipeForm';
import { categories } from '@/repositories/categories';
import { ingredients } from '@/repositories/ingredients';
import { recipes } from '@/repositories/recipes';

import { useFocusedData } from './useFocusedData';

export function useRecipeLibrary() {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => {
    const [groups, cards] = await Promise.all([categories.list(db), recipes.listCards(db)]);
    const counts = new Map<number, number>();
    for (const card of cards) counts.set(card.categoryId, (counts.get(card.categoryId) ?? 0) + 1);
    return { groups, cards, counts };
  }, [db]));
}

export function useRecipeData(id?: string) {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => {
    const [groups, items, recipe] = await Promise.all([
      categories.list(db), ingredients.list(db), id === undefined ? null : recipes.get(db, Number(id)),
    ]);
    return {
      groups, items, recipe,
      initial: makeDraft(recipe, items),
      category: groups.find((group) => group.id === recipe?.categoryId),
    };
  }, [db, id]));
}
