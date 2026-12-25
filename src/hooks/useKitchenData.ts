import { useSQLiteContext } from 'expo-sqlite';
import { useCallback } from 'react';

import { namedEntries } from '@/domain/kitchen';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';

import { useFocusedData } from './useFocusedData';

export function useInventoryData() {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => {
    const [items, rows] = await Promise.all([ingredients.list(db), inventory.list(db)]);
    return { items, stock: namedEntries(items, rows) };
  }, [db]));
}

export function usePantryData() {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => {
    const [items, rows] = await Promise.all([ingredients.list(db), pantryStaples.list(db)]);
    return { items, staples: namedEntries(items, rows) };
  }, [db]));
}
