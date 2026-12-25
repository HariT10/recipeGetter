import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, ErrorText, Field } from '@/components/Controls';
import { LoadState, page } from '@/components/Page';
import { reviewDeductions, type UsageEdits, type UsageRow } from '@/domain/deductions';
import type { CookingInput } from '@/domain/personalization';
import { quantityText } from '@/domain/validation';
import { useFormScroll } from '@/hooks/useFormScroll';
import { cookingHistory } from '@/repositories/cookingHistory';
import { CookingConflict, type CookingPreview, previewCooking } from '@/repositories/deductions';
import { colors, spacing } from '@/theme/tokens';

export interface CookingRequest {
  input: CookingInput;
  name: string;
}

function UsageCard({ row, editing, busy, change, onFocus }: {
  row: UsageRow; editing: boolean; busy: boolean; change: (patch: UsageEdits[string]) => void; onFocus: () => void;
}) {
  const skipped = row.status === 'skipped';
  const excluded = row.status === 'excluded';
  const problem = row.status === 'invalid' || row.status === 'insufficient';
  const stock = (value: number | null) => value === null ? 'Unknown' : `${quantityText(value)} ${row.stockUnit ?? 'count'}`;
  return (
    <View style={[page.card, problem && styles.problem]}>
      <View style={page.row}>
        <Text style={[page.label, page.grow]}>{row.name}</Text>
        {!skipped && <Action variant="text" label={excluded ? 'Include' : 'Skip'} disabled={busy}
          accessibilityLabel={`${excluded ? 'Include' : 'Skip'} ${row.name}`}
          onPress={() => change({ excluded: !excluded })} />}
      </View>
      <Text style={page.note}>Available · {stock(row.available)}</Text>
      {editing && !excluded && !skipped ? (
        <View style={page.row}>
          <Text style={page.label}>Using</Text>
          <View style={page.grow}>
            <Field label={`Amount used for ${row.name}`} keyboardType="default" editable={!busy}
              value={row.used} onFocus={onFocus} onChangeText={(amount) => change({ amount })} />
          </View>
          <Text style={page.label}>{row.unit}</Text>
        </View>
      ) : (
        <Text style={page.label}>
          {excluded ? 'Skipped · No deduction' : `${skipped ? 'Skipped' : 'Using'} · ${row.used || (skipped ? '' : '—')} ${row.unit}`}
        </Text>
      )}
      <Text style={page.note}>Remaining · {problem ? '—' : stock(row.remaining)}</Text>
      {problem ? <ErrorText message={row.reason} /> : row.reason && <Text style={page.note}>{row.reason}</Text>}
    </View>
  );
}

export function CookingConfirmation({ request, cancel, saved }: {
  request: CookingRequest;
  cancel: () => void;
  saved: (eventId: number, cookedAt: number, deducted: boolean) => void;
}) {
  const { input, name } = request;
  const db = useSQLiteContext();
  const { scroll, revealInput, measureViewport } = useFormScroll();
  const [preview, setPreview] = useState<CookingPreview>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<UsageEdits>({});
  const [error, setError] = useState<string>();
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const quick = input.source === 'quick';
  const plan = reviewDeductions(preview?.lines ?? [], edits);

  useEffect(() => {
    let active = true;
    previewCooking(db, input).then(
      (value) => { if (active) setPreview(value); },
      () => { if (active) setLoadFailed(true); },
    );
    return () => { active = false; };
  }, [db, input, attempt]);

  function reload() {
    setLoadFailed(false);
    setStale(false);
    setPreview(undefined);
    setEdits({});
    setError(undefined);
    setAttempt((current) => current + 1);
  }

  async function confirm(deduct: boolean) {
    if (writing.current || !preview || (deduct && (quick || stale || !plan.canDeduct))) return;
    writing.current = true;
    setBusy(true);
    const cookedAt = Date.now();
    try {
      const id = await cookingHistory.record(db, input, cookedAt, { preview, deductions: deduct ? edits : undefined });
      saved(id, cookedAt, deduct);
    } catch (failure) {
      const conflict = failure instanceof CookingConflict;
      setStale(conflict);
      setError(conflict ? failure.message : 'Couldn’t update cooking history. Nothing changed. Try again.');
      writing.current = false;
      setBusy(false);
    }
  }

  function close() {
    if (!writing.current) cancel();
  }

  return (
    <Modal visible onRequestClose={close} animationType="slide">
      <SafeAreaView style={page.screen}>
        <KeyboardAvoidingView style={page.width} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={[page.row, styles.header]}>
            <Text style={[page.label, page.grow]} numberOfLines={2}>{name}</Text>
            <Action label="Cancel" variant="text" disabled={busy} onPress={close} />
          </View>
          {!preview ? (
            <LoadState failed={loadFailed} retry={reload} message="Couldn’t load the ingredients. Please try again." />
          ) : (
            <>
              <ScrollView ref={scroll} onLayout={measureViewport} contentContainerStyle={styles.content}
                keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
                <Text accessibilityRole="header" style={page.title}>Update your kitchen inventory?</Text>
                <Text style={page.note}>{quick
                  ? 'Quick Select only records cooking. Your kitchen will stay unchanged.'
                  : 'Review the amounts below. Only included ingredients will be deducted.'}</Text>
                {plan.rows.map((row) => (
                  <UsageCard key={row.key} row={row} editing={editing} busy={busy} onFocus={revealInput}
                    change={(patch) => setEdits((current) => ({
                      ...current, [row.key]: { ...current[row.key], ...patch },
                    }))} />
                ))}
              </ScrollView>
              <View style={[page.divider, page.footer]}>
                <ErrorText message={error} />
                {stale ? <Action label="Review Latest Amounts" onPress={reload} disabled={busy} /> : !quick && (
                  <>
                    {plan.blocked && <Text style={page.note}>Edit or skip the highlighted ingredients to continue.</Text>}
                    <Action label="Deduct Ingredients" disabled={busy || !plan.canDeduct} onPress={() => confirm(true)} />
                    <Action label={editing ? 'Done Editing' : 'Edit Amounts Used'} variant="soft"
                      disabled={busy || !plan.rows.some((row) => row.status !== 'skipped')}
                      onPress={() => setEditing(!editing)} />
                  </>
                )}
                <Action label="Just Record Cooking" variant={quick ? 'primary' : 'text'} disabled={busy}
                  onPress={() => confirm(false)} />
              </View>
            </>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.page, paddingVertical: spacing.small },
  content: { ...page.content, gap: spacing.medium },
  problem: { borderColor: colors.danger },
});
