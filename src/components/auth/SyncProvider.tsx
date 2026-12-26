import type { SupabaseClient } from '@supabase/supabase-js';
import { usePathname } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { type Account, accountTransaction } from '@/database/syncProfile';
import { onQueued } from '@/repositories/syncChanges';
import { type Conflict, resolveConflict } from '@/sync/conflicts';
import { type KitchenSync, RemoteRevision, SyncContext } from '@/sync/context';
import { AccessDenied, SessionChanged, transport, Unavailable } from '@/sync/protocol';
import { retryDelay, status, synchronize } from '@/sync/worker';

export function SyncProvider({ client, account, children }: {
  client: SupabaseClient; account: Account; children: ReactNode;
}) {
  const db = useSQLiteContext();
  const [revision, refresh] = useState(0);
  const [state, setState] = useState<KitchenSync | null>(null);
  // Forms hold the original values in React state. Keep their base versions
  // stable until save or cancel so a competing edit is detected by the RPC.
  const editing = ['/recipe-form', '/inventory-form', '/categories', '/pantry'].includes(usePathname());
  const deferPull = useRef(false);
  const wake = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    deferPull.current = editing;
    if (!editing) wake.current();
  }, [editing]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const rpc = transport(client, account, signal);
    let timer: ReturnType<typeof setTimeout>;
    let running = false;
    let again = false;
    let failures = 0;
    let foreground = AppState.currentState !== 'background';
    let latest: Pick<KitchenSync, 'last' | 'pending' | 'ready' | 'conflict'> = {
      last: null, pending: 0, ready: null, conflict: null,
    };
    const actions = {
      sync: () => void run(true),
      resolve: (conflict: Conflict, choice: 'mine' | 'cloud') => void run(true, { conflict, choice }),
      drafts: () => accountTransaction(db, account, async () => {
        const rows = await db.getAllAsync<{ command: string; payload: string }>(
          'SELECT command,payload FROM sync_drafts ORDER BY saved_at DESC');
        return rows.map(r => r.command + ' · ' + JSON.stringify(JSON.parse(r.payload), null, 2));
      }),
    };
    function show(phase: KitchenSync['phase']) {
      if (!signal.aborted) setState({ ...actions, ...latest, phase });
    }
    function schedule(delay: number) {
      clearTimeout(timer);
      if (signal.aborted || !foreground) return;
      if (running) { again = true; return; }
      timer = setTimeout(() => void run(), delay);
    }
    async function run(manual = false, decision?: { conflict: Conflict; choice: 'mine' | 'cloud' }) {
      if (running || signal.aborted || !foreground) return;
      running = true;
      clearTimeout(timer);
      let phase: KitchenSync['phase'] = 'ready';
      try {
        latest = await status(db, account);
        if (signal.aborted) return;
        if (latest.conflict && !decision) { running = false; show('review'); return; }
        show('busy');
        if (decision && await resolveConflict(db, account, decision.conflict, decision.choice) && !signal.aborted) {
          refresh(v => v + 1);
        }
        const applied = await synchronize(db, account, rpc, signal, manual, () => !deferPull.current);
        if (applied && !signal.aborted) refresh(v => v + 1);
        failures = 0;
      } catch (error) {
        phase = error instanceof AccessDenied ? 'denied' : error instanceof SessionChanged ? 'session'
          : error instanceof Unavailable ? 'offline' : 'failed';
        failures++;
      }
      if (signal.aborted) return;
      try {
        latest = await status(db, account);
      } catch { phase = 'failed'; }
      running = false;
      show(latest.conflict ? 'review' : phase);
      if (!latest.conflict) {
        const due = latest.ready === null ? 30_000 : Math.max(300, latest.ready - Date.now());
        schedule(again ? 350 : failures ? retryDelay(failures) : Math.min(30_000, due));
      }
      again = false;
    }
    const unsubscribe = onQueued(db, () => schedule(450));
    wake.current = () => schedule(300);
    const online = () => void run(true);
    const listener = AppState.addEventListener('change', state => {
      foreground = state === 'active';
      if (foreground) online();
      else clearTimeout(timer);
    });
    if (typeof window !== 'undefined') window.addEventListener?.('online', online);
    void run();
    return () => {
      controller.abort();
      clearTimeout(timer);
      unsubscribe();
      listener.remove();
      if (typeof window !== 'undefined') window.removeEventListener?.('online', online);
    };
  }, [db, account, client]);

  return (
    <SyncContext.Provider value={state}>
      <RemoteRevision.Provider value={revision}>{children}</RemoteRevision.Provider>
    </SyncContext.Provider>
  );
}
