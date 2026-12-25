import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Action, ErrorText, Icon } from '@/components/Controls';
import { page } from '@/components/Page';
import { useFocusedData } from '@/hooks/useFocusedData';
import { jpegUri, readPhoto } from '@/repositories/photos';
import { categoryColor, radius, sizes } from '@/theme/tokens';
import { pickPhoto } from '@/utils/pickPhoto';

function usePhoto(id?: number) {
  const db = useSQLiteContext();
  return useFocusedData(useCallback(async () => id ? readPhoto(db, id) : null, [db, id]), { discardStale: true }).data;
}

function Picture({ uri, large, category }: { uri?: string | null; large?: boolean; category?: string }) {
  const [broken, setBroken] = useState<string>();
  if (uri && uri !== broken) {
    return <Image source={{ uri }} accessibilityLabel="Recipe photo" onError={() => setBroken(uri)}
      style={large ? styles.large : styles.thumb} resizeMode={large ? 'contain' : 'cover'} />;
  }
  const icon = category === 'Base' ? 'rice' : category === 'Meat Dish' ? 'room-service-outline'
    : category === 'Veggie Dish' ? 'carrot' : category === 'Accompaniments' ? 'bowl-mix' : 'silverware';
  return (
    <View style={[styles.thumb, styles.placeholder, { backgroundColor: categoryColor(category) }]}>
      <Icon name={icon} size={27} />
    </View>
  );
}

export function RecipePhoto({ id, category, large }: { id: number; category?: string; large?: boolean }) {
  const uri = usePhoto(id);
  return <Picture uri={uri} category={category} large={large} />;
}

export function PhotoEditor({ id, photo, change, disabled, setBusy }: {
  id?: number; photo?: string | null; change: (value: string | null) => void;
  disabled: boolean; setBusy: (busy: boolean) => void;
}) {
  const existing = usePhoto(id);
  const [error, setError] = useState<string>();
  const uri = photo === undefined ? existing : photo ? jpegUri(photo) : null;
  async function choose(camera: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await pickPhoto(camera);
      if (result.error) setError(result.error);
      if (result.data) change(result.data);
    } catch {
      setError('Couldn’t open this photo. Check permissions or choose another image.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={page.group}>
      <Text style={page.label}>Photo (optional)</Text>
      {uri && <Picture uri={uri} large />}
      <View style={page.wrap}>
        <Action label="Take photo" variant="text" icon="camera-outline" disabled={disabled} onPress={() => choose(true)} />
        <Action label={uri ? 'Replace photo' : 'Choose photo'} variant="text" icon="image-outline"
          disabled={disabled} onPress={() => choose(false)} />
        {uri && <Action label="Remove photo" variant="delete" disabled={disabled} onPress={() => change(null)} />}
      </View>
      <ErrorText message={error} />
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { width: sizes.thumbnail, height: sizes.thumbnail, borderRadius: radius.control },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  large: { width: '100%', aspectRatio: 1.6, maxHeight: 320, borderRadius: radius.card },
});
