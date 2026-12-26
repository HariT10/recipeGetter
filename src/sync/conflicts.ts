import { uuid } from 'expo';

import type { Database } from '@/database/connection';
import { type Account, accountTransaction } from '@/database/syncProfile';
import type { Change } from '@/repositories/syncChanges';
import type { Delivery } from '@/repositories/syncQueue';

import { applyRows } from './apply';
import type { RemoteRow, Snapshot } from './protocol';

type Pending = { sequence: number; operation: string; command: string; payload: string; remote: string };
type Key = Change & { sequence: number; expected: number; generation: number; predecessor: string | null };
type RowKey = Pick<Change, 'kind' | 'key'>;
const tag = (e: RowKey) => e.kind + ':' + e.key;

export function block(db: Database, account: Account, attempt: Delivery, remote: Snapshot, code: string) {
  return accountTransaction(db, account, async () => {
    const key = attempt.keys.find(k => k.kind !== 'photo' && k.action !== 'reference')!;
    const result = await db.runAsync(`UPDATE sync_outbox SET lease_until=NULL WHERE operation_id=?
      AND attempts=? AND lease_until IS NOT NULL`, attempt.operationId, attempt.attempts);
    if (result.changes) {
      await db.runAsync(`INSERT INTO sync_conflicts(kind,entity_key,operation_id,remote_value,remote_version,reason)
        VALUES(?,?,?,?,?,?)`, key.kind, key.key, attempt.operationId, JSON.stringify(remote), remote.cursor, code);
    }
  });
}

// Rejecting one proposal also invalidates later commands derived from its
// provisional results. Keep independent operations and their leases intact.
async function review(db: Database) {
  const head = await db.getFirstAsync<Pending>(`SELECT sequence,operation_id AS operation,command,payload,
    remote_value AS remote FROM sync_conflicts JOIN sync_outbox USING(operation_id) LIMIT 1`);
  if (!head) return null;
  const snapshot: Snapshot = JSON.parse(head.remote);
  const remote = new Map(snapshot.changes.map(row => [tag(row), row]));
  const keys = await db.getAllAsync<Key>(`SELECT sequence,kind,entity_key AS key,action,
    expected_version AS expected,generation,predecessor FROM sync_outbox_keys ORDER BY sequence`);
  const groups = new Map<number, Key[]>();
  for (const key of keys) {
    const group = groups.get(key.sequence) ?? [];
    group.push(key);
    groups.set(key.sequence, group);
  }
  const affected = new Map<string, Key>();
  const sequences = new Set<number>();
  for (const [sequence, group] of groups) {
    if (sequence !== head.sequence && !group.some(k => affected.has(tag(k)))) continue;
    sequences.add(sequence);
    for (const k of group) if (k.action !== 'reference') affected.set(tag(k), k);
  }
  const first = groups.get(head.sequence)!;
  const primary = first.find(k => k.action !== 'reference' && k.kind !== 'photo')!;
  const current = remote.get(tag(primary));
  const canKeep = head.command.endsWith('.update') && !!current?.value && current.version > primary.expected &&
    first.every(k => k === primary || k.kind === 'photo' || (k.action === 'reference' &&
      remote.get(tag(k))?.version === k.expected && remote.get(tag(k))?.value));
  return { head, first, current, remote, primary, canKeep, affected, sequences, last: keys.at(-1)!.sequence };
}

function summary(value: Record<string, unknown> | null | undefined, remote: Map<string, RemoteRow>) {
  if (!value) return 'Removed or unavailable';
  if (Array.isArray(value.ingredients)) {
    const lines = value.ingredients.map(line => {
      const ingredient = remote.get('ingredient:' + line.ingredientId);
      const name = ingredient?.kind === 'ingredient' && ingredient.value?.name;
      return [name || 'Ingredient', line.quantity, line.unit].filter(Boolean).join(' ');
    });
    return [value.name, ...lines, value.instructions].filter(Boolean).join(' · ');
  }
  if ('quantity' in value) return [value.quantity ?? 'Amount unknown', value.unit].filter(Boolean).join(' ');
  if ('rating' in value) return value.rating === 'like' ? 'Liked' : 'Disliked';
  if ('enabled' in value) return value.enabled ? 'Enabled' : 'Disabled';
  if (typeof value.name === 'string') return value.name;
  return 'Saved';
}

export async function conflictDetails(db: Database) {
  const info = await review(db);
  if (!info) return null;
  const { head, sequences, last, canKeep, current, remote } = info;
  const payload = JSON.parse(head.payload);
  const balances: string[] = [];
  if (head.command === 'cook') {
    for (const row of payload.deductions) {
      const ingredient = remote.get('ingredient:' + row.ingredientId);
      const name = ingredient?.kind === 'ingredient' && ingredient.value?.name;
      const stock = remote.get('stock:' + row.ingredientId);
      balances.push(`${name || 'Stock'} · ${row.after} ${row.stockUnit ?? ''} here · ${summary(stock?.value, remote)} in cloud`);
    }
  }
  return {
    operation: head.operation, last, count: sequences.size, canKeep, command: head.command,
    mine: head.command === 'cook' ? 'Cooking and any deductions' : summary(payload.value, remote),
    cloud: head.command === 'cook' ? 'Cooking could not be confirmed' : summary(current?.value, remote),
    balances,
  };
}
export type Conflict = NonNullable<Awaited<ReturnType<typeof conflictDetails>>>;

export function resolveConflict(db: Database, account: Account, shown: Conflict, choice: 'mine' | 'cloud') {
  return accountTransaction(db, account, async () => {
    const info = await review(db);
    if (!info || info.head.operation !== shown.operation || info.last !== shown.last) {
      throw new Error('Review the latest changes');
    }
    const { head, current, primary, first, affected, sequences, remote } = info;
    if (choice === 'mine') {
      if (!info.canKeep || !current) throw new Error('Unsafe resolution');
      // Preserve the immutable rejected operation. Retry the reviewed edit as
      // a fresh command in the same FIFO slot, rebinding later dependencies.
      const replacement = uuid.v4();
      await db.runAsync('DELETE FROM sync_conflicts WHERE operation_id=?', head.operation);
      await db.runAsync('UPDATE sync_outbox_keys SET predecessor=NULL WHERE predecessor=?', head.operation);
      await db.runAsync('DELETE FROM sync_outbox WHERE sequence=?', head.sequence);
      await db.runAsync(`INSERT INTO sync_outbox(sequence,profile_id,operation_id,command,payload,created_at)
        SELECT ?,id,?,?,?,? FROM sync_profile`, head.sequence, replacement, head.command, head.payload, Date.now());
      for (const k of first) {
        const version = k === primary ? current.version : k.expected;
        await db.runAsync(`INSERT INTO sync_outbox_keys(sequence,kind,entity_key,action,generation,expected_version)
          VALUES(?,?,?,?,?,?)`, head.sequence, k.kind, k.key, k.action, k.generation, version);
        if (k.action !== 'reference') {
          await db.runAsync(`UPDATE sync_entity_state SET server_version=?,
            last_operation_id=CASE WHEN last_operation_id=? THEN ? ELSE last_operation_id END
            WHERE kind=? AND entity_key=?`, version, head.operation, replacement, k.kind, k.key);
          await db.runAsync(`UPDATE sync_outbox_keys SET predecessor=? WHERE kind=? AND entity_key=?
            AND sequence>? AND predecessor IS NULL`, replacement, k.kind, k.key, head.sequence);
        }
      }
      return false;
    }
    // Archive only the rejected group and remove it atomically with the
    // restoration. A missing FK or failed write rolls the entire decision back.
    await db.runAsync('DELETE FROM sync_conflicts WHERE operation_id=?', head.operation);
    for (const sequence of [...sequences].reverse()) {
      await db.runAsync(`INSERT INTO sync_drafts SELECT operation_id,command,payload,?
        FROM sync_outbox WHERE sequence=?`, Date.now(), sequence);
      await db.runAsync('DELETE FROM sync_outbox WHERE sequence=?', sequence);
    }
    const restore = new Map<string, RemoteRow>();
    for (const [label, k] of affected) {
      if (k.kind !== 'photo') restore.set(label, remote.get(label) ?? {
        kind: k.kind, key: k.key, version: 0, value: null,
      });
    }
    // Restore missing dependencies only. Pulling unrelated catalogue rows
    // here could collide with another device's still-pending name changes.
    const requireParent = async (kind: 'ingredient' | 'category', key: string) => {
      const table = kind === 'category' ? 'categories' : 'ingredients';
      const parent = remote.get(kind + ':' + key);
      if (parent?.value && !await db.getFirstAsync(`SELECT 1 FROM ${table} WHERE sync_id=?`, key)) {
        restore.set(tag(parent), parent);
      }
    };
    for (const row of restore.values()) {
      if (row.kind === 'recipe' && row.value) {
        await requireParent('category', row.value.categoryId);
        for (const line of row.value.ingredients) await requireParent('ingredient', line.ingredientId);
      }
    }
    return applyRows(db, [...restore.values()], true);
  });
}
