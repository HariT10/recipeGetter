import { Text, View } from 'react-native';

import { Action, ErrorText, Field } from '@/components/Controls';
import { page } from '@/components/Page';
import type { Ingredient } from '@/domain/models';
import { previewIngredients } from '@/domain/pasteIngredients';
import type { IngredientDraft } from '@/domain/recipeForm';

export function PasteIngredients({ existing, items, add, disabled, onFocus, text, setText }: {
  text?: string;
  setText: (value?: string) => void;
  existing: IngredientDraft[];
  items: Ingredient[];
  add: (lines: Omit<IngredientDraft, 'key'>[]) => void;
  disabled: boolean;
  onFocus: () => void;
}) {
  if (text === undefined) return <Action label="Paste Ingredients" variant="soft" disabled={disabled}
    icon="clipboard-text-outline" onPress={() => setText('')} />;
  const { lines, errors } = previewIngredients(text, existing, items);
  return (
    <View style={page.card}>
      <Text style={page.label}>Paste one ingredient per line</Text>
      <Field multiline label="Ingredient list" value={text} onChangeText={setText} onFocus={onFocus}
        placeholder={'500g chicken\n1/2 tsp turmeric\nSalt to taste'} editable={!disabled} />
      <Text style={page.label}>Preview · Edit the list above to correct it</Text>
      {lines.map(line => <Text key={line.name} style={page.note}>{line.name} · {line.amount} {line.unit}</Text>)}
      {errors.map(message => <ErrorText key={message} message={message} />)}
      <Action label="Add to recipe" disabled={disabled || !lines.length || !!errors.length}
        onPress={() => { add(lines); setText(undefined); }} />
      <Action label="Cancel paste" variant="text" disabled={disabled} onPress={() => setText(undefined)} />
    </View>
  );
}
