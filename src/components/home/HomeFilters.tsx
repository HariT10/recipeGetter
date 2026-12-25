import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, Choice, Field, Icon } from '@/components/Controls';
import { page } from '@/components/Page';
import { normalizeSpacing } from '@/domain/validation';
import type { HomeData } from '@/hooks/useHomeData';
import { colors, radius, sizes, spacing, typography } from '@/theme/tokens';

export function Selector({ labels, second, onChange }: {
  labels: [string, string];
  second: boolean;
  onChange: (second: boolean) => void;
}) {
  return (
    <View style={styles.selector}>
      {labels.map((label, index) => {
        const active = second === (index === 1);
        return (
          <Pressable accessibilityRole="radio" accessibilityLabel={label}
            accessibilityState={{ checked: active }} key={label}
            onPress={() => { if (!active) onChange(index === 1); }}
            style={[styles.segment, active && styles.selected]}>
            <Text style={[styles.option, active && styles.selectedText]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function QuickSelect({ data, selected, onChange, onFocus }: {
  data: HomeData;
  selected: number[];
  onChange: (ids: number[]) => void;
  onFocus: () => void;
}) {
  const [query, setQuery] = useState('');
  const term = normalizeSpacing(query).toLowerCase();
  const matches = data.items.filter((item) => item.name.includes(term));
  const choices = matches.filter((item) => !data.enabled.has(item.id));
  const included = matches.filter((item) => data.enabled.has(item.id));

  return (
    <View style={page.group}>
      <Field label="Search ingredients" placeholder="Search ingredients" value={query}
        autoCorrect={false} returnKeyType="search" onChangeText={setQuery} onFocus={onFocus}
        leading="magnify"
        trailing={query ? (
          <Action label="Clear search" variant="text" iconOnly onPress={() => setQuery('')}
            icon="close-circle" />
        ) : null} />
      {!matches.length ? (
        <Text style={page.note}>No matching ingredients. Try another name.</Text>
      ) : (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips} key={term}>
          {choices.map(({ id, name }) => (
            <Choice key={id} label={name} selected={selected.includes(id)}
              onPress={() => {
                onChange(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
                setQuery('');
              }} />
          ))}
          {included.map(({ id, name }) => (
            <View style={styles.included} key={id}>
              <Icon name="check" size={15} />
              <Text style={styles.staple}>{name} · staple</Text>
            </View>
          ))}
        </ScrollView>
      )}
      <View style={page.row}>
        <Text accessibilityLiveRegion="polite" style={[page.note, page.grow]}>
          {selected.length} selected · {data.enabled.size} {data.enabled.size === 1 ? 'staple' : 'staples'} included
        </Text>
        {selected.length > 0 && (
          <Action variant="text" label="Clear selection" onPress={() => { onChange([]); setQuery(''); }} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  selector: {
    flexDirection: 'row', padding: spacing.tiny, gap: spacing.tiny, borderRadius: radius.card,
    backgroundColor: colors.secondary,
  },
  segment: {
    flex: 1, minHeight: sizes.touch, padding: spacing.tiny, borderRadius: radius.control,
    alignItems: 'center', justifyContent: 'center',
  },
  selected: { backgroundColor: colors.primary },
  option: { ...typography.chip, textAlign: 'center', color: colors.primary },
  selectedText: { color: colors.surface },
  chips: { gap: spacing.small },
  included: {
    flexDirection: 'row', gap: spacing.tiny, alignItems: 'center', minHeight: sizes.touch,
    paddingHorizontal: spacing.compact, borderRadius: radius.pill, backgroundColor: colors.secondary,
  },
  staple: { ...typography.chip, color: colors.primary },
});
