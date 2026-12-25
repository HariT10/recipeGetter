import { type ComponentRef, useCallback, useEffect, useRef } from 'react';
import { Keyboard, type LayoutChangeEvent, ScrollView, TextInput } from 'react-native';

import { sizes, spacing } from '@/theme/tokens';

import { Platform } from 'react-native';

export function useFormScroll() {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef(0);
  const revealInput = useCallback(() => {
    if (Platform.OS === 'web') return;

    const input = TextInput.State.currentlyFocusedInput();
    const keyboard = Keyboard.metrics();
    if (input && keyboard && viewport.current > 0) {
      // The native scroll helper assumes a full-screen scroll view. Account for
      // the safe area, page header and fixed save button using the resized height.
      const inset = Math.max(0, keyboard.screenY - viewport.current);
      // Leave room for one suggestion row or an inline error below the field.
      const below = Math.min(sizes.touch + spacing.large, viewport.current / 3);
      scroll.current?.scrollResponderScrollNativeHandleToKeyboard(input, inset + below, true);
    }
  }, []);

  function measureViewport(event: LayoutChangeEvent) {
    viewport.current = event.nativeEvent.layout.height;
    revealInput();
  }

  useEffect(() => {
    const listener = Keyboard.addListener('keyboardDidShow', revealInput);
    return () => listener.remove();
  }, [revealInput]);

  return { scroll, revealInput, measureViewport };
}
