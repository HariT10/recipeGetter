import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';

import type { IngredientSource } from '@/domain/ingredientMatching';
import { categories } from '@/repositories/categories';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { recipes } from '@/repositories/recipes';

import { useFocusedData } from './useFocusedData';

export function useHomeData(source: IngredientSource['type']) {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => {
    const [dishes, groups, items, staples, stock] = await Promise.all([
      recipes.listForRecommendations(db), categories.list(db), ingredients.list(db),
      pantryStaples.list(db), source === 'kitchen' ? inventory.list(db) : [],
    ]);
    const enabled = new Set(staples.filter((item) => item.enabled).map((item) => item.ingredientId));
    return {
      source, dishes, groups, items, staples, stock, enabled,
      ingredients: new Map(items.map(({ id, name }) => [id, name])),
      categories: new Map(groups.map(({ id, name }) => [id, name])),
    };
  }, [db, source]));
}

export type HomeData = NonNullable<ReturnType<typeof useHomeData>['data']>;
