import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';

import { Action, Choice, ErrorText, Field } from '@/components/Controls';
import { IngredientNameField } from '@/components/IngredientNameField';
import { LoadState, Page, page } from '@/components/Page';
import { type Stock, type StockDraft, stockDraft, validateStock } from '@/domain/kitchen';
import { type Ingredient, units } from '@/domain/models';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useFormScroll } from '@/hooks/useFormScroll';
import { useInventoryData } from '@/hooks/useKitchenData';
import { inventory } from '@/repositories/inventory';

export default function InventoryFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, failed, retry } = useInventoryData();
  const item = data?.stock.find((entry) => String(entry.ingredientId) === id);
  const missing = !!data && id !== undefined && !item;

  return (
    <Page title={id === undefined ? 'Add Ingredient' : 'Edit Ingredient'} cancel fallback="/kitchen">
      {!data || failed || missing ? (
        <LoadState failed={failed} retry={retry} missing={missing}
          message={missing ? 'This ingredient is no longer in My Kitchen.' : 'Couldn’t load your ingredients. Please try again.'} />
      ) : (
        <InventoryForm key={id ?? 'new'} item={item} stock={data.stock} items={data.items} />
      )}
    </Page>
  );
}

function InventoryForm({ item, stock, items }: { item?: Stock; stock: Stock[]; items: Ingredient[] }) {
  const db = useSQLiteContext();
  const router = useRouter();
  const initial = stockDraft(item);
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const { input, errors } = validateStock(draft, stock, item?.ingredientId);
  const dirty = draft.name !== initial.name || draft.unit !== initial.unit || draft.amount !== initial.amount;
  const finish = useDiscardGuard(dirty, saving);
  const { scroll, revealInput, measureViewport } = useFormScroll();

  function change(patch: Partial<StockDraft>) {
    setFailure(undefined);
    setDraft((previous) => ({ ...previous, ...patch }));
  }

  async function save() {
    if (saving) return;
    Keyboard.dismiss();
    setSubmitted(true);
    if (!input) {
      if (errors.name) scroll.current?.scrollTo({ y: 0 });
      return;
    }
    setSaving(true);
    setFailure(undefined);
    try {
      await inventory.saveByName(db, input, item?.ingredientId);
    } catch {
      setFailure('Couldn’t save this ingredient. Your changes are still here. Try again.');
      setSaving(false);
      return;
    }
    finish();
    router.dismissTo({ pathname: '/kitchen', params: { saved: item ? 'updated' : 'added' } });
  }

  return (
    <>
      <ScrollView ref={scroll} onLayout={measureViewport} contentContainerStyle={page.content}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={page.group}>
          <Text style={page.label}>Ingredient name</Text>
          <IngredientNameField
            label="Ingredient name" value={draft.name} items={items}
            error={submitted ? errors.name : undefined} disabled={saving}
            onFocus={revealInput} onChange={(name) => change({ name })}
          />
          <Text style={page.note}>
            {item ? 'Changing the name only changes this inventory entry. Recipes and staples keep their original ingredient.'
              : 'Choose a suggestion or type a new ingredient.'}
          </Text>
        </View>
        <View style={page.card}>
          <View style={page.group}>
            <Text style={page.label}>Quantity (optional)</Text>
            <Field label="Quantity" placeholder="e.g. 1.5" keyboardType="decimal-pad"
              value={draft.amount} error={submitted ? errors.amount : undefined} editable={!saving}
              onFocus={revealInput} onChangeText={(amount) => change({ amount })} />
            <Text style={page.note}>Leave blank if you’re unsure how much you have.</Text>
          </View>
          <Text style={page.label}>Unit (optional)</Text>
          <View style={page.wrap}>
            {[null, ...units].map((unit) => (
              <Choice key={unit ?? 'none'} label={unit ?? 'No unit'} selected={draft.unit === unit}
                disabled={saving} onPress={() => { Keyboard.dismiss(); change({ unit }); }} />
            ))}
          </View>
          {submitted && <ErrorText message={errors.unit} />}
        </View>
      </ScrollView>
      <View style={[page.footer, page.divider]}>
        <ErrorText message={failure} />
        <Action label={saving ? 'Saving…' : 'Save Ingredient'} disabled={saving} onPress={save} />
      </View>
    </>
  );
}
