import type { Database } from './connection';
import type { Profile } from './syncProfile';

// v8 gave each newly seeded account its own random IDs. Keep these IDs and
// immutable outbox bytes. Only the transport translates them to shared IDs.
export async function addCloudSync(db: Database, profile: Profile = { mode: 'guest' }) {
  if (profile.mode !== 'account') return;
  await db.execAsync(`
    CREATE TABLE sync_seed_ids (
      local_id TEXT PRIMARY KEY, cloud_id TEXT NOT NULL UNIQUE
    ) STRICT, WITHOUT ROWID;
    INSERT INTO sync_seed_ids
      SELECT sync_id, printf('00000000-0000-4000-8000-%012d',id)
      FROM categories WHERE is_default AND id BETWEEN 1 AND 3
      UNION ALL
      SELECT i.sync_id, printf('00000000-0000-4000-8000-%012d',i.id+3)
      FROM ingredients i WHERE i.id BETWEEN 1 AND 7 AND NOT EXISTS (
        SELECT 1 FROM sync_outbox_keys WHERE kind='ingredient' AND entity_key=i.sync_id AND action='create'
      );

    CREATE TABLE sync_drafts (
      operation_id TEXT PRIMARY KEY, command TEXT NOT NULL, payload TEXT NOT NULL,
      saved_at INTEGER NOT NULL
    ) STRICT;

    -- The server installs the exact same seed set at revision one under its
    -- account lock. Offline edits to defaults start from that baseline.
    UPDATE sync_entity_state SET server_version=1 WHERE server_version=0
      AND kind IN ('category','ingredient','staple') AND entity_key IN (SELECT local_id FROM sync_seed_ids);
    UPDATE sync_outbox_keys SET expected_version=1 WHERE expected_version=0
      AND kind IN ('category','ingredient','staple') AND entity_key IN (SELECT local_id FROM sync_seed_ids);
  `);
}
