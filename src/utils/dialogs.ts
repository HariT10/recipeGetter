import { Alert, Platform, type AlertButton } from 'react-native';

// React Native Web's Alert is a no-op. Keep native button labels and require
// an explicit confirmation before running any destructive callback on web.
export function showAlert(title: string, message?: string, buttons?: [
  AlertButton & { style: 'cancel' },
  AlertButton & { onPress: () => void },
]) {
  if (Platform.OS !== 'web') {
    Alert.alert(title, message, buttons);
    return;
  }

  const detail = [title, message].filter(Boolean).join('\n\n');
  if (!buttons) window.alert(detail);
  else if (window.confirm(detail)) buttons[1].onPress();
  else buttons[0].onPress?.();
}
