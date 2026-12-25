import { useSQLiteContext } from 'expo-sqlite';
import { createContext, type ReactNode, useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { Action, ErrorText } from '@/components/Controls';
import { page } from '@/components/Page';
import { undoWindowMs } from '@/domain/deductions';
import { cookingHistory } from '@/repositories/cookingHistory';
import { CookingConflict } from '@/repositories/deductions';

import { CookingConfirmation, type CookingRequest } from './CookingConfirmation';

const StartCooking = createContext<((request: CookingRequest) => void) | null>(null);

export function CookButton({ input, name }: CookingRequest) {
  const start = useContext(StartCooking);
  return (
    <Action label="I Cooked This" hint={`Review ingredients and record ${name}`}
      variant="soft" onPress={() => start?.({ input, name })}
      icon="check-circle-outline" />
  );
}

interface Receipt {
  eventId: number;
  name: string;
  cookedAt: number;
  deducted: boolean;
}

function UndoCooking({ receipt, dismiss, onChange }: {
  receipt: Receipt; dismiss: () => void; onChange?: (deducted: boolean) => void;
}) {
  const db = useSQLiteContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const writing = useRef(false);
  const expire = useEffectEvent(dismiss);
  useEffect(() => {
    const timer = setTimeout(() => expire(), Math.max(0, receipt.cookedAt + undoWindowMs - Date.now()));
    return () => clearTimeout(timer);
  }, [receipt.cookedAt]);

  async function undo() {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      await cookingHistory.undo(db, receipt.eventId);
      dismiss();
      onChange?.(receipt.deducted);
    } catch (failure) {
      setError(failure instanceof CookingConflict ? failure.message : 'Couldn’t undo cooking. Please try again.');
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={[page.footer, page.divider]}>
      <View style={page.row}>
        <View style={page.grow}>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={page.label}>
            {receipt.deducted ? 'Kitchen updated and cooking recorded' : 'Added to history'}
          </Text>
          <Text style={page.note} numberOfLines={1}>Cooked · {receipt.name}</Text>
        </View>
        <Action label="Undo" hint={`Undo cooking ${receipt.name}`} variant="text" disabled={busy} onPress={undo} />
      </View>
      <ErrorText message={error} />
    </View>
  );
}

// A deduction can move a result between groups or remove it entirely. Keep
// confirmation and Undo on the screen, independent of the card's lifetime.
export function CookingProvider({ children, onChange }: {
  children: ReactNode; onChange?: (deducted: boolean) => void;
}) {
  const [request, setRequest] = useState<CookingRequest>();
  const [receipts, setReceipts] = useState<Receipt[]>([]);

  return (
    <StartCooking.Provider value={setRequest}>
      {children}
      {receipts.map((receipt) => (
        <UndoCooking key={receipt.eventId} receipt={receipt} onChange={onChange}
          dismiss={() => setReceipts((current) => current.filter((item) => item.eventId !== receipt.eventId))} />
      ))}
      {request && (
        <CookingConfirmation request={request} cancel={() => setRequest(undefined)}
          saved={(eventId, cookedAt, deducted) => {
            setRequest(undefined);
            setReceipts((current) => [...current, { eventId, cookedAt, deducted, name: request.name }]);
            onChange?.(deducted);
          }} />
      )}
    </StartCooking.Provider>
  );
}
