import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as Picker from 'expo-image-picker';
import { Platform } from 'react-native';

export async function pickPhoto(camera: boolean) {
  if (camera && Platform.OS !== 'web' && !(await Picker.requestCameraPermissionsAsync()).granted) {
    return { error: 'Camera access is off. Choose a photo or enable camera access in Settings.' };
  }
  // The system photo picker grants access to the selected image only.
  const pick = camera ? Picker.launchCameraAsync : Picker.launchImageLibraryAsync;
  const result = await pick({ mediaTypes: ['images'] });
  if (result.canceled) return {};
  const { uri, width, height } = result.assets[0];
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > 1280) context.resize(width >= height ? { width: 1280 } : { height: 1280 });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.76, base64: true });
  if (!saved.base64) throw new Error('No image returned.');
  return { data: saved.base64 };
}
