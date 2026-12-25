import { useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useRef, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';

import { Action, Choice, ErrorText, Field } from '@/components/Controls';
import { page } from '@/components/Page';
import type { Category, Ingredient } from '@/domain/models';
import { blankLine, type RecipeDraft, validateDraft } from '@/domain/recipeForm';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useFormScroll } from '@/hooks/useFormScroll';
import { recipes } from '@/repositories/recipes';
import { spacing } from '@/theme/tokens';

import { PasteIngredients } from './PasteIngredients';
import { PhotoEditor } from './RecipePhoto';
import { IngredientRow } from './IngredientRow';

interface RecipeFormProps {
  initial: RecipeDraft;
  recipeId?: number;
  groups: Category[];
  items: Ingredient[];
}

export function RecipeForm({ initial, recipeId, groups, items }: RecipeFormProps) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [photo, setPhoto] = useState<string | null>();
  const [picking, setPicking] = useState(false);
  const [paste, setPaste] = useState<string>();
  const pendingPaste = !!paste?.trim();
  const [focusKey, setFocusKey] = useState<number>();
  const nextKey = useRef(initial.lines.length);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const { scroll, revealInput, measureViewport } = useFormScroll();
  const positions = useRef<Record<string, number>>({});
  const finish = useDiscardGuard(pendingPaste || photo !== undefined || JSON.stringify(draft) !== JSON.stringify(initial), saving);
  const { input, errors } = validateDraft(draft);

  function change(values: Partial<RecipeDraft>) {
    setFailure(undefined);
    setDraft((current) => ({ ...current, ...values }));
  }

  async function save() {
    if (saving || picking || pendingPaste) return;
    Keyboard.dismiss();
    setSubmitted(true);
    if (!input) {
      const first = errors.name ? 'name' : errors.category ? 'category' : Object.keys(errors.lines)[0] ?? 'ingredients';
      scroll.current?.scrollTo({ y: Math.max(0, (positions.current[first] ?? 0) - spacing.small) });
      return;
    }
    setSaving(true);
    setFailure(undefined);
    try {
      if (recipeId === undefined) {
        const id = await recipes.create(db, input, photo);
        finish();
        router.replace({ pathname: '/recipe/[id]', params: { id } });
      } else {
        if (!await recipes.update(db, recipeId, input, photo)) {
          setFailure('This recipe no longer exists. Your edits are still here.');
          setSaving(false);
          return;
        }
        finish();
        if (router.canGoBack()) router.back();
        else router.replace({ pathname: '/recipe/[id]', params: { id: recipeId } });
      }
    } catch {
      setFailure('Couldn’t save this recipe. Your changes are still here. Try again.');
      setSaving(false);
    }
  }

  return (
    <>
      <ScrollView
        ref={scroll} onLayout={measureViewport} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={[page.content, { gap: spacing.compact }]}
      >
        <View style={page.group}>
          <Text style={page.label}>Recipe name</Text>
          <Field
            label="Recipe name" placeholder="e.g. Lemon rice" autoCapitalize="sentences"
            value={draft.name} editable={!saving} onFocus={revealInput}
            onChangeText={(name) => change({ name })} error={submitted ? errors.name : undefined}
          />
        </View>
        <View style={page.group} onLayout={(e) => { positions.current.category = e.nativeEvent.layout.y; }}>
          <Text style={page.label}>Category</Text>
          <View style={page.wrap}>
            {groups.map(({ id, name }) => (
              <Choice key={id} label={name} selected={id === draft.categoryId}
                disabled={saving} onPress={() => change({ categoryId: id })} />
            ))}
          </View>
          {submitted && <ErrorText message={errors.category} />}
        </View>
        <PhotoEditor id={recipeId} photo={photo} change={setPhoto} disabled={saving || picking} setBusy={setPicking} />
        <View style={page.group} onLayout={(e) => { positions.current.ingredients = e.nativeEvent.layout.y; }}>
          <Text accessibilityRole="header" style={page.title}>Ingredients</Text>
          <Text style={page.note}>Choose a suggestion or type a new ingredient to save it with this recipe.</Text>
          {submitted && <ErrorText message={errors.ingredients} />}
        </View>
        <PasteIngredients text={paste} setText={setPaste} existing={draft.lines} items={items} disabled={saving} onFocus={revealInput}
          add={(lines) => {
            const kept = draft.lines.filter(line => line.name.trim() || line.amount.trim() || line.unit);
            change({ lines: [...kept, ...lines.map(line => ({ ...line, key: nextKey.current++ }))] });
          }} />
        {draft.lines.map((line, index) => (
          <View key={line.key} onLayout={(e) => { positions.current[line.key] = e.nativeEvent.layout.y; }}>
            <IngredientRow
              number={index + 1} line={line} items={items} disabled={saving}
              errors={submitted ? errors.lines[line.key] : undefined} onFocus={revealInput}
              autoFocus={line.key === focusKey}
              onChange={(patch) => change({
                lines: draft.lines.map((row) => row.key === line.key ? { ...row, ...patch } : row),
              })}
              onRemove={() => change({ lines: draft.lines.filter((row) => row.key !== line.key) })}
            />
          </View>
        ))}
        <Action
          label="Add ingredient" variant="soft" disabled={saving}
          icon="plus"
          onPress={() => {
            setFocusKey(nextKey.current);
            change({ lines: [...draft.lines, blankLine(nextKey.current++)] });
          }}
        />
        <View style={page.group}>
          <Text style={page.label}>How to Make (optional)</Text>
          <Field
            label="Cooking instructions" placeholder="Write the steps here…" multiline
            value={draft.instructions} editable={!saving} onFocus={revealInput}
            onChangeText={(instructions) => change({ instructions })}
          />
        </View>
      </ScrollView>
      <View style={[page.footer, page.divider]}>
        {pendingPaste && <Text style={page.note}>Add the preview to your recipe or cancel the paste before saving.</Text>}
        <ErrorText message={failure} />
        <Action label={saving ? 'Saving…' : 'Save Recipe'} disabled={saving || picking || pendingPaste} onPress={save} />
      </View>
    </>
  );
}
