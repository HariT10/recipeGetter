import { uuid } from 'expo';

import type { Database } from './connection';
import type { Profile } from './syncProfile';

// The runner holds BEGIN IMMEDIATE. Add columns in place so no FK, sequence,
// revision, JPEG or user-facing integer ID needs to be rewritten.
async function addIdentities(db: Database) {
  for (const table of ['categories', 'ingredients', 'recipes', 'cooking_events', 'recipe_photos']) {
    const key = table === 'recipe_photos' ? 'recipe_id' : 'id';
    await db.execAsync(`ALTER TABLE ${table} ADD COLUMN sync_id TEXT CHECK (
      length(sync_id) = 36 AND sync_id GLOB '????????-????-4???-[89ab]???-????????????'
      AND length(replace(sync_id, '-', '')) = 32 AND sync_id NOT GLOB '*[^0-9a-f-]*'
    )`);
    const rows = await db.getAllAsync<{ id: number }>(`SELECT ${key} AS id FROM ${table}`);
    for (const { id } of rows) {
      await db.runAsync(`UPDATE ${table} SET sync_id = ? WHERE ${key} = ?`, uuid.v4(), id);
    }
    await db.execAsync(`
      CREATE UNIQUE INDEX ${table}_by_sync_id ON ${table}(sync_id);
      CREATE TRIGGER ${table}_require_id AFTER INSERT ON ${table} WHEN NEW.sync_id IS NULL
        BEGIN SELECT RAISE(ABORT, 'Missing sync ID'); END;
      CREATE TRIGGER ${table}_keep_id BEFORE UPDATE OF sync_id ON ${table} WHEN OLD.sync_id IS NOT NEW.sync_id
        BEGIN SELECT RAISE(ABORT, 'Immutable sync ID'); END;
    `);
  }
}

async function backfillHistory(db: Database) {
  await db.execAsync(`
    ALTER TABLE cooking_event_recipes ADD COLUMN recipe_sync_id TEXT;
    ALTER TABLE cooking_event_recipes ADD COLUMN category_sync_id TEXT;
    ALTER TABLE cooking_deductions ADD COLUMN ingredient_sync_id TEXT;

    UPDATE cooking_event_recipes SET
      recipe_sync_id = (SELECT sync_id FROM recipes WHERE id = recipe_id),
      category_sync_id = (SELECT sync_id FROM categories WHERE id = category_id AND is_default = 1);
    UPDATE cooking_deductions SET ingredient_sync_id = (
      SELECT i.sync_id FROM ingredients i JOIN inventory s ON s.ingredient_id = i.id
      WHERE i.id = cooking_deductions.ingredient_id AND s.revision = cooking_deductions.stock_revision
    );
  `);

  // AUTOINCREMENT proves recipe continuity, even across repeated appearances
  // of a deleted dish. Custom category and ingredient numbers can be reused.
  const missing = await db.getAllAsync<{ recipe_id: number }>(
    'SELECT DISTINCT recipe_id FROM cooking_event_recipes WHERE recipe_sync_id IS NULL',
  );
  for (const { recipe_id } of missing) {
    await db.runAsync('UPDATE cooking_event_recipes SET recipe_sync_id = ? WHERE recipe_id = ?', uuid.v4(), recipe_id);
  }
  for (const [table, key] of [['cooking_event_recipes', 'category'], ['cooking_deductions', 'ingredient']]) {
    const rows = await db.getAllAsync<{ event_id: number; id: number }>(
      `SELECT event_id, ${key}_id AS id FROM ${table} WHERE ${key}_sync_id IS NULL`,
    );
    for (const { event_id, id } of rows) {
      await db.runAsync(`UPDATE ${table} SET ${key}_sync_id = ? WHERE event_id = ? AND ${key}_id = ?`,
        uuid.v4(), event_id, id);
    }
  }

  const events = await db.getAllAsync<{ id: number; sync_id: string; request_id: string | null }>(
    'SELECT id, sync_id, request_id FROM cooking_events',
  );
  for (const event of events) {
    const request = event.request_id ?? uuid.v4();
    if (event.request_id === null) {
      await db.runAsync('UPDATE cooking_events SET request_id = ? WHERE id = ?', request, event.id);
    }
    await db.runAsync('INSERT INTO cooking_requests(request_id, event_sync_id, operation_id) VALUES (?, ?, ?)',
      request, event.sync_id, uuid.v4());
  }
  await db.execAsync(`
    -- A legacy archive might contain only snapshots of the highest recipe IDs.
    UPDATE sqlite_sequence SET seq = (SELECT max(recipe_id) FROM cooking_event_recipes)
      WHERE name = 'recipes' AND seq < (SELECT max(recipe_id) FROM cooking_event_recipes);
    INSERT INTO sqlite_sequence(name, seq)
      SELECT 'recipes', max(recipe_id) FROM cooking_event_recipes
      HAVING count(*) > 0 AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'recipes');

    CREATE TRIGGER require_dish_snapshot AFTER INSERT ON cooking_event_recipes
      WHEN NEW.recipe_sync_id IS NULL OR NEW.category_sync_id IS NULL
      BEGIN SELECT RAISE(ABORT, 'Missing dish snapshot'); END;
    CREATE TRIGGER require_deduction_snapshot AFTER INSERT ON cooking_deductions
      WHEN NEW.ingredient_sync_id IS NULL
      BEGIN SELECT RAISE(ABORT, 'Missing deduction snapshot'); END;
    CREATE TRIGGER keep_dish_snapshot BEFORE UPDATE OF recipe_sync_id, category_sync_id ON cooking_event_recipes
      BEGIN SELECT RAISE(ABORT, 'Immutable dish snapshot'); END;
    CREATE TRIGGER keep_deduction_snapshot BEFORE UPDATE OF ingredient_sync_id ON cooking_deductions
      BEGIN SELECT RAISE(ABORT, 'Immutable deduction snapshot'); END;
    CREATE TRIGGER keep_request BEFORE UPDATE OF request_id ON cooking_events
      BEGIN SELECT RAISE(ABORT, 'Immutable cooking request'); END;
    CREATE TRIGGER require_cooking_request AFTER INSERT ON cooking_events
      WHEN NEW.request_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM cooking_requests WHERE request_id = NEW.request_id AND event_sync_id = NEW.sync_id
      ) BEGIN SELECT RAISE(ABORT, 'Missing cooking request'); END;
  `);
}

async function createSyncTables(db: Database, profile: Profile) {
  await db.execAsync(`
    CREATE TABLE sync_profile (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      id TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL CHECK (mode IN ('guest','demo','account')),
      project_id TEXT, owner_id TEXT,
      protocol_version INTEGER NOT NULL DEFAULT 1,
      import_id TEXT, import_phase TEXT,
      server_cursor INTEGER NOT NULL DEFAULT 0, last_success_at INTEGER,
      training_generation INTEGER NOT NULL DEFAULT 0,
      CHECK ((mode = 'account' AND project_id IS NOT NULL AND owner_id IS NOT NULL)
          OR (mode <> 'account' AND project_id IS NULL AND owner_id IS NULL))
    ) STRICT;
    CREATE TRIGGER no_profile_replacement BEFORE INSERT ON sync_profile WHEN EXISTS (SELECT 1 FROM sync_profile)
      BEGIN SELECT RAISE(ABORT, 'Immutable profile'); END;
    CREATE TRIGGER keep_profile BEFORE UPDATE OF mode, id, project_id, owner_id ON sync_profile
      BEGIN SELECT RAISE(ABORT, 'Immutable profile'); END;
    CREATE TRIGGER keep_profile_row BEFORE DELETE ON sync_profile
      BEGIN SELECT RAISE(ABORT, 'Immutable profile'); END;

    CREATE TABLE cooking_requests (
      request_id TEXT PRIMARY KEY, event_sync_id TEXT NOT NULL UNIQUE, operation_id TEXT NOT NULL UNIQUE
    ) STRICT, WITHOUT ROWID;

    CREATE TABLE sync_entity_state (
      kind TEXT NOT NULL, entity_key TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 0, server_version INTEGER NOT NULL DEFAULT 0,
      deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
      last_operation_id TEXT,
      PRIMARY KEY (kind, entity_key)
    ) STRICT, WITHOUT ROWID;

    CREATE TABLE sync_outbox (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      profile_id TEXT NOT NULL REFERENCES sync_profile(id),
      operation_id TEXT NOT NULL UNIQUE, command TEXT NOT NULL,
      request_id TEXT UNIQUE REFERENCES cooking_requests(request_id),
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      created_at INTEGER NOT NULL, hold_until INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error_code TEXT,
      lease_until INTEGER,
      CHECK ((command = 'cook') = (request_id IS NOT NULL))
    ) STRICT;
    CREATE TRIGGER account_outbox BEFORE INSERT ON sync_outbox
      WHEN NOT EXISTS (SELECT 1 FROM sync_profile WHERE mode = 'account' AND id = NEW.profile_id)
      BEGIN SELECT RAISE(ABORT, 'Account profile required'); END;
    CREATE TRIGGER immutable_command BEFORE UPDATE OF sequence, profile_id, operation_id, command,
      request_id, payload, created_at, hold_until ON sync_outbox
      BEGIN SELECT RAISE(ABORT, 'Immutable command'); END;

    CREATE TABLE sync_outbox_keys (
      sequence INTEGER NOT NULL REFERENCES sync_outbox(sequence) ON DELETE CASCADE,
      kind TEXT NOT NULL, entity_key TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('create','update','delete','reference')),
      generation INTEGER NOT NULL, expected_version INTEGER NOT NULL,
      predecessor TEXT REFERENCES sync_outbox(operation_id),
      PRIMARY KEY (sequence, kind, entity_key),
      FOREIGN KEY (kind, entity_key) REFERENCES sync_entity_state(kind, entity_key)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX pending_by_key ON sync_outbox_keys(kind, entity_key, sequence);
    CREATE INDEX pending_by_predecessor ON sync_outbox_keys(predecessor);

    CREATE TABLE sync_conflicts (
      kind TEXT NOT NULL, entity_key TEXT NOT NULL,
      operation_id TEXT NOT NULL REFERENCES sync_outbox(operation_id),
      remote_value TEXT, remote_version INTEGER NOT NULL, reason TEXT NOT NULL,
      PRIMARY KEY (kind, entity_key)
    ) STRICT, WITHOUT ROWID;

    CREATE TABLE sync_photo_transfers (
      photo_id TEXT PRIMARY KEY, recipe_sync_id TEXT NOT NULL, file_key TEXT NOT NULL UNIQUE,
      jpeg TEXT, expected_digest TEXT, direction TEXT NOT NULL CHECK (direction IN ('upload','download')),
      state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0
    ) STRICT, WITHOUT ROWID;
  `);
  const account = profile.mode === 'account' ? profile : null;
  await db.runAsync(
    'INSERT INTO sync_profile(singleton, id, mode, project_id, owner_id) VALUES (1, ?, ?, ?, ?)',
    uuid.v4(), profile.mode, account?.projectId ?? null, account?.ownerId ?? null,
  );
}

export async function addSynchronization(db: Database, profile: Profile = { mode: 'guest' }) {
  await addIdentities(db);
  await createSyncTables(db, profile);
  await backfillHistory(db);
  await db.execAsync(`
    -- One key per aggregate, including one-member meals. Numeric target keys stay local.
    CREATE VIEW sync_feedback_keys AS
      SELECT target_key, substr(target_key, 1, 5) || group_concat(sync_id, ',') AS entity_key FROM (
        SELECT f.target_key, r.sync_id FROM feedback_recipes f JOIN recipes r ON r.id = f.recipe_id
        ORDER BY f.target_key, r.sync_id
      ) GROUP BY target_key;
  `);
  if (profile.mode !== 'demo') await db.execAsync(`
    INSERT INTO sync_entity_state(kind, entity_key)
      SELECT 'category', sync_id FROM categories UNION ALL
      SELECT 'ingredient', sync_id FROM ingredients UNION ALL
      SELECT 'recipe', sync_id FROM recipes UNION ALL
      SELECT 'photo', sync_id FROM recipe_photos UNION ALL
      SELECT 'event', sync_id FROM cooking_events UNION ALL
      SELECT 'stock', i.sync_id FROM inventory s JOIN ingredients i ON s.ingredient_id = i.id UNION ALL
      SELECT 'staple', i.sync_id FROM pantry_staples p JOIN ingredients i ON p.ingredient_id = i.id UNION ALL
      SELECT 'favourite', r.sync_id FROM favourite_recipes f JOIN recipes r ON f.recipe_id = r.id UNION ALL
      SELECT 'feedback', entity_key FROM sync_feedback_keys;
  `);
  if (await db.getFirstAsync('PRAGMA foreign_key_check')) throw new Error('Invalid relationships after sync migration.');
}
