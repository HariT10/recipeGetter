import type { Database } from './connection';

// Version 5. Legacy events have no request ID or deductions. A fresh stock
// revision also distinguishes a deleted and re-created entry with the same amount.
export async function addDeductions(db: Database) {
  await db.execAsync(`
    ALTER TABLE cooking_events ADD COLUMN request_id TEXT;
    CREATE UNIQUE INDEX cooking_by_request ON cooking_events(request_id) WHERE request_id IS NOT NULL;

    ALTER TABLE inventory ADD COLUMN revision TEXT;
    CREATE TRIGGER stock_inserted AFTER INSERT ON inventory BEGIN
      UPDATE inventory SET revision = hex(randomblob(16)) WHERE ingredient_id = NEW.ingredient_id;
    END;
    CREATE TRIGGER stock_changed AFTER UPDATE OF ingredient_id, quantity, unit ON inventory BEGIN
      UPDATE inventory SET revision = hex(randomblob(16)) WHERE ingredient_id = NEW.ingredient_id;
    END;

    CREATE TABLE cooking_deductions (
      event_id INTEGER NOT NULL REFERENCES cooking_events(id) ON DELETE CASCADE,
      ingredient_id INTEGER NOT NULL,
      used_amount TEXT NOT NULL,
      used_unit TEXT NOT NULL,
      stock_unit TEXT,
      quantity_before REAL NOT NULL,
      quantity_after REAL NOT NULL CHECK (quantity_after >= 0 AND quantity_after < quantity_before),
      stock_revision TEXT NOT NULL,
      PRIMARY KEY (event_id, ingredient_id)
    ) STRICT, WITHOUT ROWID;
  `);
}
