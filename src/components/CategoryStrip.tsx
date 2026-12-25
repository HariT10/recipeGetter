import { type ComponentRef, type ReactNode, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { sizes, spacing } from '@/theme/tokens';

import { Action } from './Controls';

export function CategoryStrip({ children }: { children: ReactNode }) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  const [content, setContent] = useState(0);
  const [offset, setOffset] = useState(0);
  const overflow = width > 0 && content > width + 1;
  const end = offset >= content - (width - sizes.touch) - 1;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <ScrollView horizontal ref={scroll} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: spacing.small }} showsHorizontalScrollIndicator
        onContentSizeChange={value => setContent(value)} scrollEventThrottle={100}
        onScroll={e => setOffset(e.nativeEvent.contentOffset.x)}>
        {children}
      </ScrollView>
      {overflow && <Action variant="text" iconOnly label={end ? 'First categories' : 'More categories'}
        icon={end ? 'chevron-left' : 'chevron-right'}
        onPress={() => scroll.current?.scrollTo({ x: end ? 0 : offset + width - sizes.touch * 2 })} />}
    </View>
  );
}
