import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native';

import { categoryColor, colors, radius, sizes, spacing, typography } from '@/theme/tokens';

export type SymbolName = keyof typeof MaterialCommunityIcons.glyphMap;

export function Icon({ name, color = colors.primary, size = sizes.icon }: {
  name: SymbolName;
  color?: string;
  size?: number;
}) {
  return (
    <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <MaterialCommunityIcons name={name} size={size} color={color} />
    </View>
  );
}

type ActionProps = {
  label: string;
  accessibilityLabel?: string;
  hint?: string;
  onPress: () => void;
  disabled?: boolean;
  icon?: SymbolName;
  variant?: 'primary' | 'soft' | 'text' | 'delete';
  iconOnly?: boolean;
};

export function Action({
  label, accessibilityLabel = label, hint, onPress, icon, disabled, variant = 'primary', iconOnly,
}: ActionProps) {
  const color = variant === 'primary' ? colors.surface : variant === 'delete' ? (iconOnly ? colors.muted : colors.danger) : colors.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        variant === 'primary' && styles.primary,
        variant === 'soft' && styles.soft,
        iconOnly && styles.iconOnly,
        (pressed || disabled) && styles.dim,
      ]}
    >
      {icon && <Icon name={icon} color={color} size={iconOnly ? 21 : 19} />}
      {!iconOnly && <Text style={[styles.actionLabel, { color }]}>{label}</Text>}
    </Pressable>
  );
}

export function Choice({ label, selected, onPress, disabled }: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected && styles.selected, pressed && styles.dim]}
    >
      {selected && <Icon name="check" size={16} color={colors.surface} />}
      <Text style={[styles.chipLabel, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, error, trailing, leading, ...props }: TextInputProps & {
  label: string;
  error?: string;
  trailing?: ReactNode;
  leading?: SymbolName;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <View style={[styles.inputBox, focused && styles.focus, !!error && styles.invalid]}>
        {leading && <Icon name={leading} color={colors.muted} size={20} />}
        <TextInput
          {...props}
          accessibilityLabel={label}
          placeholderTextColor={colors.muted}
          selectionColor={colors.primary}
          onFocus={(event) => { setFocused(true); props.onFocus?.(event); }}
          onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
          style={[styles.input, props.multiline && styles.multiline]}
        />
        {trailing}
      </View>
      <ErrorText message={error} />
    </View>
  );
}

export function ErrorText({ message }: { message?: string }) {
  if (!message) return null;
  return <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{message}</Text>;
}

export function SuccessText({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <View style={styles.success}>
      <Icon name="check-circle" size={19} />
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.successText}>
        {message}
      </Text>
    </View>
  );
}

export function CategoryTag({ name }: { name: string }) {
  return <Text style={[styles.tag, { backgroundColor: categoryColor(name) }]}>{name}</Text>;
}

const styles = StyleSheet.create({
  action: {
    minHeight: sizes.touch, minWidth: sizes.touch, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: spacing.small, borderRadius: radius.control,
  },
  primary: { backgroundColor: colors.primary, minHeight: sizes.button, paddingHorizontal: spacing.medium },
  soft: { backgroundColor: colors.secondary, paddingHorizontal: spacing.compact },
  actionLabel: { ...typography.label, flexShrink: 1, textAlign: 'center' },
  iconOnly: { width: sizes.touch, paddingHorizontal: 0 },
  dim: { opacity: 0.65 },
  chip: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.tiny,
    paddingHorizontal: spacing.medium, minWidth: sizes.touch, minHeight: sizes.touch,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.divider, backgroundColor: colors.surface,
  },
  chipLabel: { ...typography.chip, color: colors.primary, flexShrink: 1 },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  selectedText: { color: colors.surface },
  field: { gap: spacing.tiny, flexShrink: 1, minWidth: 0 },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.small,
    paddingHorizontal: spacing.compact, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.outline, borderRadius: radius.control,
  },
  focus: { borderColor: colors.primary },
  invalid: { borderColor: colors.danger },
  input: {
    ...typography.input, color: colors.ink, minHeight: sizes.touch, minWidth: 0, flex: 1,
    paddingVertical: spacing.compact, paddingHorizontal: 0,
  },
  multiline: { minHeight: 144, maxHeight: 220, textAlignVertical: 'top' },
  error: { ...typography.note, color: colors.danger },
  success: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.small },
  successText: { ...typography.note, color: colors.primary, flexShrink: 1 },
  tag: {
    ...typography.note, color: colors.ink, fontWeight: '600',
    borderRadius: radius.control, paddingVertical: spacing.tiny, paddingHorizontal: spacing.compact,
    alignSelf: 'flex-start', overflow: 'hidden', flexShrink: 1,
  },
});
