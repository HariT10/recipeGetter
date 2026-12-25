import { useState } from 'react';
import { Keyboard, ScrollView, StyleSheet } from 'react-native';

import { ingredientMatches } from '@/domain/ingredients';
import type { Ingredient } from '@/domain/models';
import { spacing } from '@/theme/tokens';

import { Action, Field } from './Controls';

interface NameFieldProps {
  label: string;
  value: string;
  items: Ingredient[];
  disabled: boolean;
  error?: string;
  autoFocus?: boolean;
  onFocus: () => void;
  onChange: (name: string) => void;
}

export function IngredientNameField({
  label, value, items, disabled, error, autoFocus, onFocus, onChange,
}: NameFieldProps) {
  const [searching, setSearching] = useState(false);
  const matches = searching ? ingredientMatches(items, value) : [];

  return (
    <>
      <Field
        label={label} placeholder="Ingredient name" value={value} error={error}
        editable={!disabled} autoFocus={autoFocus} autoCorrect={false}
        onFocus={() => { setSearching(true); onFocus(); }}
        onBlur={() => setSearching(false)}
        onChangeText={(name) => { setSearching(true); onChange(name); }}
      />
      {matches.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions}>
          {matches.map((item) => (
            <Action key={item.id} variant="soft" disabled={disabled} label={item.name}
              onPress={() => {
                onChange(item.name);
                setSearching(false);
                Keyboard.dismiss();
              }} />
          ))}
        </ScrollView>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  suggestions: { gap: spacing.small },
});
