import { PlaceholderScreen } from '@/components/PlaceholderScreen';

export default function HomeScreen() {
  return (
    <PlaceholderScreen
      title="Home"
      symbol={{ ios: 'fork.knife', android: 'restaurant' }}
      description="Meal ideas based on what you have in your kitchen will appear here."
    />
  );
}
