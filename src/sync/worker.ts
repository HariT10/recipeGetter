import type { Database } from '@/database/connection';
import { type Account, accountTransaction } from '@/database/syncProfile';
import { acknowledge, claimNext, scheduleRetry } from '@/repositories/syncQueue';

import { applyRows } from './apply';
import { block, conflictDetails } from './conflicts';
import { type Alias, protocol, Rejected, type Rpc, SessionChanged } from './protocol';

export function status(db: Database, account: Account) {
  return accountTransaction(db, account, async () => {
    const profile = await db.getFirstAsync<{ last: number | null; pending: number; ready: number | null }>(`
      SELECT last_success_at AS last,(SELECT count(*) FROM sync_outbox) AS pending,
        (SELECT max(hold_until,next_attempt_at,coalesce(lease_until,0))
          FROM sync_outbox ORDER BY sequence LIMIT 1) AS ready FROM sync_profile`);
    if (!profile) throw new Error('Missing profile');
    return { ...profile, conflict: await conflictDetails(db) };
  });
}

export type SyncStatus = Awaited<ReturnType<typeof status>>;
export const retryDelay = (attempt: number) =>
  Math.floor(Math.min(60_000, 1_000 * 2 ** Math.min(6, attempt)) * (0.75 + Math.random() * 0.25));

// FIFO push first. PostgreSQL checks exact base versions, including references.
// Never install a pull over a local edit, even one made while the RPC was in flight.
export async function synchronize(
  db: Database, account: Account, rpc: Rpc, signal: AbortSignal, manual = false, canApply = () => true,
) {
  const active = () => { if (signal.aborted) throw new SessionChanged(); };
  const start = await accountTransaction(db, account, async () => {
    active();
    if (await db.getFirstAsync('SELECT 1 FROM sync_conflicts')) return null;
    if (manual) await db.execAsync('UPDATE sync_outbox SET next_attempt_at=0 WHERE lease_until IS NULL');
    const state = await db.getFirstAsync<{ cursor: number; pending: number }>(
      'SELECT server_cursor AS cursor, EXISTS(SELECT 1 FROM sync_outbox) AS pending FROM sync_profile');
    if (!state) throw new Error('Missing profile');
    return { ...state, aliases: await db.getAllAsync<Alias>('SELECT * FROM sync_seed_ids') };
  });
  if (!start) return false;
  const server = protocol(rpc, account, start.aliases, signal);
  // The first pull establishes the shared default rows before any queued
  // references are checked. If there are edits, take a fresh snapshot after.
  const initial = start.cursor === 0 ? await server.pull(0) : null;
  for (let i = 0; start.pending && i < 50; i++) {
    active();
    const attempt = await claimNext(db, account);
    if (!attempt) break;
    try {
      active();
      const receipts = await server.push(attempt);
      if (!await acknowledge(db, account, attempt, receipts, true)) return false;
    } catch (error) {
      active();
      if (error instanceof Rejected) {
        try {
          const snapshot = await server.pull(0);
          await block(db, account, attempt, snapshot, error.message);
          return false;
        } catch (failure) {
          active();
          await scheduleRetry(db, account, attempt, Date.now() + retryDelay(attempt.attempts), 'review');
          throw failure;
        }
      }
      await scheduleRetry(db, account, attempt, Date.now() + retryDelay(attempt.attempts), 'retry');
      throw error;
    }
  }
  active();
  const clean = await accountTransaction(db, account, async () => !await db.getFirstAsync('SELECT 1 FROM sync_outbox'));
  if (!clean || !canApply()) return false;
  const delta = initial && !start.pending ? initial : await server.pull(start.cursor);
  return accountTransaction(db, account, async () => {
    active();
    if (!canApply() || !await db.getFirstAsync(`SELECT 1 FROM sync_profile WHERE server_cursor=?
      AND NOT EXISTS(SELECT 1 FROM sync_outbox)`, start.cursor)) return false;
    const changed = await applyRows(db, delta.changes);
    active();
    if (!canApply()) throw new Error('Local edit in progress');
    await db.runAsync('UPDATE sync_profile SET server_cursor=?,last_success_at=?', delta.cursor, Date.now());
    return changed;
  });
}
