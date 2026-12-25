import type { Ingredient } from './models';
import { normalizeSpacing } from './validation';

export function ingredientMatches(items: Ingredient[], query: string) {
  const term = normalizeSpacing(query).toLowerCase();
  if (!term) return [];
  return items.filter(({ name }) => name.includes(term))
    .sort((a, b) => Number(b.name.startsWith(term)) - Number(a.name.startsWith(term)))
    .slice(0, 5);
}
