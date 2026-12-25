import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { Action, Choice, ErrorText, Field, Icon } from '@/components/Controls';
import { IngredientNameField } from '@/components/IngredientNameField';
import { page } from '@/components/Page';
import { flexibleAmounts, type Ingredient, units } from '@/domain/models';
import type { IngredientDraft, LineErrors } from '@/domain/recipeForm';
import { colors, radius, sizes, spacing, typography } from '@/theme/tokens';

interface IngredientRowProps {
  number: number;
  line: IngredientDraft;
  items: Ingredient[];
  errors?: LineErrors;
  disabled: boolean;
  autoFocus: boolean;
  onFocus: () => void;
  onChange: (patch: Partial<IngredientDraft>) => void;
  onRemove: () => void;
}

export function IngredientRow({
  number, line, items, errors, disabled, autoFocus, onFocus, onChange, onRemove,
}: IngredientRowProps) {
  const [choosing, setChoosing] = useState(false);

  const flexible = line.unit === 'As needed' || line.unit === 'To taste';
  return (
    <View style={[page.card, styles.card]}>
      <View style={page.row}>
        <Text style={[page.label, page.grow]}>Ingredient {number}</Text>
        <Action variant="delete" label="Remove ×" accessibilityLabel={`Remove ingredient ${number}`}
          disabled={disabled} onPress={onRemove} />
      </View>
      <IngredientNameField
        label={`Ingredient ${number} name`}
        items={items}
        value={line.name}
        error={errors?.name}
        disabled={disabled}
        autoFocus={autoFocus}
        onFocus={() => { setChoosing(false); onFocus(); }}
        onChange={(name) => onChange({ name })}
      />
      <View style={styles.amount}>
        {!flexible && <View style={page.grow}>
          <Field
            label={`Ingredient ${number} quantity`} placeholder="e.g. 1/2"
            keyboardType="default" value={line.amount} error={errors?.amount}
            editable={!disabled} onFocus={() => { setChoosing(false); onFocus(); }}
            onChangeText={(amount) => onChange({ amount })}
          />
        </View>}
        <View style={[page.grow, page.group]}>
          <Pressable
            accessibilityLabel={`Ingredient ${number} unit`}
            accessibilityValue={{ text: line.unit ?? 'Choose unit' }}
            accessibilityRole="button"
            accessibilityState={{ expanded: choosing, disabled }}
            disabled={disabled}
            onPress={() => { Keyboard.dismiss(); setChoosing(!choosing); }}
            style={[page.row, styles.selector, errors?.unit && styles.invalid]}
          >
            <Text style={[styles.unit, !line.unit && styles.hint]}>{line.unit ?? 'Unit'}</Text>
            <Icon name="chevron-down" size={18} />
          </Pressable>
          <ErrorText message={errors?.unit} />
        </View>
      </View>
      {choosing && (
        <View style={page.wrap}>
          {[...units, ...flexibleAmounts].map((unit) => (
            <Choice key={unit} label={unit} selected={unit === line.unit} disabled={disabled}
              onPress={() => { onChange({ unit, amount: unit === 'As needed' || unit === 'To taste' ? '' : line.amount }); setChoosing(false); }} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingTop: spacing.tiny },
  amount: { flexDirection: 'row', gap: spacing.compact, alignItems: 'flex-start' },
  selector: {
    borderRadius: radius.control, borderWidth: 1, borderColor: colors.outline,
    paddingHorizontal: spacing.compact, minHeight: sizes.touch + 2,
  },
  unit: { ...typography.input, color: colors.ink, flexShrink: 1 },
  hint: { color: colors.muted },
  invalid: { borderColor: colors.danger },
});
