import { useLocalSearchParams } from 'expo-router';

import { LoadState, Page } from '@/components/Page';
import { RecipeForm } from '@/components/recipes/RecipeForm';
import { useRecipeData } from '@/hooks/useRecipeData';

export default function RecipeFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, failed, retry } = useRecipeData(id);
  const missing = id !== undefined && !!data && !data.recipe;
  return (
    <Page title={id === undefined ? 'Add Recipe' : 'Edit Recipe'} cancel>
      {!data || failed || missing ? (
        <LoadState failed={failed} retry={retry} missing={missing} />
      ) : (
        <RecipeForm
          key={id ?? 'new'}
          recipeId={data.recipe?.id}
          initial={data.initial}
          groups={data.groups}
          items={data.items}
        />
      )}
    </Page>
  );
}
