import { PlaceholderScreen } from '@/components/PlaceholderScreen';

export default function KitchenScreen() {
  return (
    <PlaceholderScreen
      title="My Kitchen"
      symbol={{ ios: 'carrot', android: 'grocery' }}
      description="This is where you’ll keep track of fresh ingredients and pantry staples."
    />
  );
}
