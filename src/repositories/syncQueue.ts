import type { Database } from '@/database/connection';
import { type Account, accountTransaction } from '@/database/syncProfile';

import type { Change, Entity } from './syncChanges';

interface Attempt {
  operationId: string;
  attempts: number;
}

interface Command extends Attempt {
  sequence: number;
  command: string;
  payload: string;
  requestId: string | null;
}

type CommandKey = Change & { generation: number; expectedVersion: number };
export type Receipt = Entity & { version: number };
export type Delivery = NonNullable<Awaited<ReturnType<typeof claimNext>>>;

function checkTime(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid queue time.');
}

// One file, one writer, strict FIFO. A lock never spans a delivery attempt.
// If a future worker stops, another attempt can recover the same bytes and ID.
export function claimNext(db: Database, account: Account, now = Date.now()) {
  return accountTransaction(db, account, async profileId => {
    const until = now + 60_000;
    checkTime(now);
    checkTime(until);
    const row = await db.getFirstAsync<Command>(
      `SELECT sequence, operation_id AS operationId, command, payload, request_id AS requestId, attempts
       FROM sync_outbox WHERE profile_id = ? AND sequence = (SELECT min(sequence) FROM sync_outbox)
       AND hold_until <= ? AND next_attempt_at <= ? AND (lease_until IS NULL OR lease_until <= ?)
       AND NOT EXISTS (SELECT 1 FROM sync_conflicts WHERE operation_id = sync_outbox.operation_id)`,
      profileId, now, now, now,
    );
    if (!row) return null;
    const keys = await db.getAllAsync<CommandKey>(
      `SELECT kind, entity_key AS key, action, generation, expected_version AS expectedVersion
       FROM sync_outbox_keys WHERE sequence = ? ORDER BY kind, entity_key`, row.sequence,
    );
    await db.runAsync('UPDATE sync_outbox SET attempts = attempts + 1, lease_until = ? WHERE sequence = ?',
      until, row.sequence);
    return { ...row, attempts: row.attempts + 1, keys };
  });
}

export function scheduleRetry(db: Database, account: Account, attempt: Attempt, at: number, code: string) {
  return accountTransaction(db, account, async profileId => {
    checkTime(at);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(code)) throw new Error('Invalid retry code.');
    const result = await db.runAsync(
      `UPDATE sync_outbox SET next_attempt_at = ?, last_error_code = ?, lease_until = NULL
       WHERE profile_id = ? AND operation_id = ? AND attempts = ? AND lease_until IS NOT NULL`,
      at, code, profileId, attempt.operationId, attempt.attempts,
    );
    return result.changes === 1;
  });
}

// Acknowledge only this attempt. More recent generations, local values,
// tombstones and the independent pull cursor must survive its receipt.
export function acknowledge(db: Database, account: Account, attempt: Attempt, receipts: readonly Receipt[], deferPhotos = false) {
  return accountTransaction(db, account, async profileId => {
    const pending = await db.getFirstAsync<{ sequence: number }>(
      `SELECT sequence FROM sync_outbox WHERE profile_id = ? AND operation_id = ?
       AND attempts = ? AND lease_until IS NOT NULL`, profileId, attempt.operationId, attempt.attempts,
    );
    if (!pending) return false;
    const writes = await db.getAllAsync<Entity & { expectedVersion: number }>(
      `SELECT kind, entity_key AS key, expected_version AS expectedVersion FROM sync_outbox_keys
       WHERE sequence = ? AND action <> 'reference' AND (? = 0 OR kind <> 'photo')`, pending.sequence, Number(deferPhotos),
    );
    if (writes.length !== receipts.length) throw new Error('Incomplete receipt.');
    for (const { kind, key, expectedVersion } of writes) {
      const result = receipts.find(r => r.kind === kind && r.key === key);
      if (!result || !Number.isSafeInteger(result.version) || result.version <= expectedVersion) {
        throw new Error('Invalid receipt.');
      }
      const updated = await db.runAsync(
        'UPDATE sync_entity_state SET server_version = ? WHERE kind = ? AND entity_key = ? AND server_version = ?',
        result.version, kind, key, expectedVersion,
      );
      if (!updated.changes) throw new Error('Stale receipt.');
      await db.runAsync(
        `UPDATE sync_outbox_keys SET predecessor = NULL, expected_version = ?
         WHERE predecessor = ? AND kind = ? AND entity_key = ?`, result.version, attempt.operationId, kind, key,
      );
    }
    if (deferPhotos) {
      await db.runAsync("UPDATE sync_outbox_keys SET predecessor = NULL WHERE predecessor = ? AND kind = 'photo'",
        attempt.operationId);
    }
    await db.runAsync('DELETE FROM sync_outbox WHERE sequence = ?', pending.sequence);
    return true;
  });
}
