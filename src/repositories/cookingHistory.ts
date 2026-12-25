import { type Database, transaction, withConnection } from '@/database/connection';
import { undoWindowMs } from '@/domain/deductions';
import { type CookedDish, type CookingEvent, type CookingInput, validateTarget } from '@/domain/personalization';

import { type Confirmation, CookingConflict, deductInTransaction, restoreInTransaction } from './deductions';
import { trackOperation } from './syncChanges';
import { cancelCooking, reserveCooking, trackCooking } from './syncCooking';

type EventRow = Omit<CookingEvent, 'dishes' | 'surprise' | 'categoryFiltered'> & CookedDish & {
  surprise: number;
  categoryFiltered: number;
};

export const cookingHistory = {
  record(db: Database, input: CookingInput, cookedAt = Date.now(), confirmation?: Confirmation) {
    return transaction(db, async () => {
      validateTarget(input);
      const identity = await reserveCooking(db, confirmation?.preview);
      const event = await db.runAsync(
        `INSERT INTO cooking_events (cooked_at, kind, source, surprise, category_filtered, request_id, sync_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        cookedAt, input.kind, input.source, Number(input.surprise), Number(input.categoryFiltered),
        identity.requestId, identity.eventKey,
      );
      for (const recipeId of input.recipeIds) {
        const snapshot = await db.runAsync(
          `INSERT INTO cooking_event_recipes
             (event_id, recipe_id, recipe_name, category_id, category_name, recipe_sync_id, category_sync_id)
           SELECT ?, r.id, r.name, c.id, c.name, r.sync_id, c.sync_id FROM recipes r
           JOIN categories c ON c.id = r.category_id WHERE r.id = ?`,
          event.lastInsertRowId, recipeId,
        );
        if (snapshot.changes !== 1) throw new Error('A recipe is no longer available.');
      }
      if (confirmation?.deductions !== undefined) {
        await deductInTransaction(db, event.lastInsertRowId, input, confirmation.preview, confirmation.deductions);
      }
      await trackCooking(db, event.lastInsertRowId, identity, input, cookedAt);
      return event.lastInsertRowId;
    });
  },

  list(db: Database) {
    return withConnection(db, async () => {
      const rows = await db.getAllAsync<EventRow>(
        `SELECT e.id, e.cooked_at AS cookedAt, e.kind, e.source, e.surprise,
                e.category_filtered AS categoryFiltered, d.recipe_id AS recipeId, d.recipe_name AS name,
                d.category_id AS categoryId, d.category_name AS categoryName
         FROM cooking_events e JOIN cooking_event_recipes d ON d.event_id = e.id
         ORDER BY e.cooked_at DESC, e.id DESC, d.category_id`,
      );
      const events: CookingEvent[] = [];
      for (const { recipeId, name, categoryId, categoryName, surprise, categoryFiltered, ...row } of rows) {
        let event = events[events.length - 1];
        if (event?.id !== row.id) {
          event = { ...row, surprise: !!surprise, categoryFiltered: !!categoryFiltered, dishes: [] };
          events.push(event);
        }
        event.dishes.push({ recipeId, name, categoryId, categoryName });
      }
      return events;
    });
  },

  undo(db: Database, eventId: number, now = Date.now()) {
    return transaction(db, async () => {
      const event = await db.getFirstAsync<{ cookedAt: number; key: string; requestId: string }>(
        'SELECT cooked_at AS cookedAt, sync_id AS key, request_id AS requestId FROM cooking_events WHERE id = ?', eventId,
      );
      if (!event) return false;
      const elapsed = now - event.cookedAt;
      if (!Number.isSafeInteger(elapsed) || elapsed < 0 || elapsed >= undoWindowMs) {
        throw new CookingConflict('The time to undo has passed.');
      }
      await restoreInTransaction(db, eventId);
      await cancelCooking(db, eventId, event.key, event.requestId, now);
      const deleted = await db.runAsync('DELETE FROM cooking_events WHERE id = ?', eventId);
      if (deleted.changes !== 1) throw new Error('Could not undo cooking.');
      return true;
    });
  },

  // History deletion intentionally leaves current stock alone.
  remove(db: Database, eventId: number) {
    return transaction(db, async () => {
      const event = await db.getFirstAsync<{ key: string }>('SELECT sync_id AS key FROM cooking_events WHERE id = ?', eventId);
      if (!event) return false;
      const result = await db.runAsync('DELETE FROM cooking_events WHERE id = ?', eventId);
      if (!result.changes) return false;
      await trackOperation(db, 'event.delete', [{ kind: 'event', key: event.key, action: 'delete' }], event);
      return true;
    });
  },
};
