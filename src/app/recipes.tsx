import { PlaceholderScreen } from '@/components/PlaceholderScreen';

export default function RecipesScreen() {
  return (
    <PlaceholderScreen
      title="Recipes"
      symbol={{ ios: 'books.vertical', android: 'library_books' }}
      description="Your saved recipes and cooking instructions will appear here."
    />
  );
}
