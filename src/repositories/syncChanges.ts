import { uuid } from 'expo';

import type { Database } from '@/database/connection';

type Kind = 'category' | 'ingredient' | 'recipe' | 'stock' | 'staple' | 'event' | 'favourite' | 'feedback' | 'photo';
export type Entity = { kind: Kind; key: string };
export type Change = Entity & { action: 'create' | 'update' | 'delete' | 'reference' };
export type Snapshot = Entity & { value: object; references?: Entity[] };

// Compare stored values inside the caller's write transaction. A repeated
// desired state is a no-op. A stock move replaces both keys with one command.
export async function trackEdit(db: Database, before: Snapshot | null, after: Snapshot | null, extra: Change[] = []) {
  const entity = after ?? before;
  if (!entity) return;
  if (before && after && before.key === after.key && JSON.stringify(before.value) === JSON.stringify(after.value)) {
    return;
  }
  const { kind, key } = entity;
  const moved = before && after && before.key !== after.key;
  const action = !after ? 'delete' : !before || moved ? 'create' : 'update';
  const changes: Change[] = [{ kind, key, action }, ...extra];
  if (moved) changes.push({ kind, key: before.key, action: 'delete' });
  for (const ref of after?.references ?? []) changes.push({ ...ref, action: 'reference' });
  await trackOperation(db, `${kind}.${moved ? 'move' : action}`, changes, { key, value: after?.value ?? null });
}

interface Operation {
  id?: string;
  requestId?: string;
  holdUntil?: number;
  localOnly?: boolean;
}

// Wake the profile's debounced worker. Its next read queues behind this
// transaction on the same connection, so it only sees committed commands.
const listeners = new WeakMap<Database, () => void>();

export function onQueued(db: Database, notify: () => void) {
  listeners.set(db, notify);
  return () => listeners.delete(db);
}

// Only local repository writes call this. Migrations, receipt handling and
// incoming SQL have no enqueue trigger or process-wide suppression flag.
export async function trackOperation(
  db: Database, command: string, changes: Change[], payload: object, operation: Operation = {},
) {
  const profile = await db.getFirstAsync<{ id: string; mode: string }>('SELECT id, mode FROM sync_profile');
  if (!profile) throw new Error('Missing sync profile.');
  if (profile.mode === 'demo') return;
  const id = operation.id ?? uuid.v4();
  const queued = profile.mode === 'account' && !operation.localOnly;
  if (changes.some(c => c.kind === 'event' || c.kind === 'feedback')) {
    await db.runAsync('UPDATE sync_profile SET training_generation = training_generation + 1');
  }

  for (const { kind, key, action } of changes) {
    if (action === 'reference') continue;
    await db.runAsync(
      `INSERT INTO sync_entity_state(kind, entity_key, generation, deleted, last_operation_id)
       VALUES (?, ?, 1, ?, ?) ON CONFLICT(kind, entity_key) DO UPDATE SET
         generation = generation + 1, deleted = excluded.deleted, last_operation_id = excluded.last_operation_id`,
      kind, key, Number(action === 'delete'), id,
    );
  }
  if (!queued) return;

  const result = await db.runAsync(
    `INSERT INTO sync_outbox(profile_id, operation_id, command, request_id, payload, created_at, hold_until)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    profile.id, id, command, operation.requestId ?? null, JSON.stringify(payload), Date.now(), operation.holdUntil ?? 0,
  );
  if (!result.changes) throw new Error('Could not queue local change.');
  for (const { kind, key, action } of changes) {
    // A later edit or read depends on the most recent unsent write to this key.
    // Only its receipt can supply the correct expected version.
    const inserted = await db.runAsync(
      `INSERT INTO sync_outbox_keys(sequence, kind, entity_key, action, generation, expected_version, predecessor)
       SELECT ?, kind, entity_key, ?, generation, server_version, (
         SELECT o.operation_id FROM sync_outbox_keys k JOIN sync_outbox o USING(sequence)
         WHERE k.kind = s.kind AND k.entity_key = s.entity_key AND k.action <> 'reference'
         ORDER BY k.sequence DESC LIMIT 1
       ) FROM sync_entity_state s WHERE kind = ? AND entity_key = ?`,
      result.lastInsertRowId, action, kind, key,
    );
    if (!inserted.changes) throw new Error('Missing sync state.');
  }
  listeners.get(db)?.();
}
