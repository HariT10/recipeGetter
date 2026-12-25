import { uuid } from 'expo';

import type { Database } from '@/database/connection';
import { undoWindowMs } from '@/domain/deductions';
import type { CookingInput } from '@/domain/personalization';
import { quantityText } from '@/domain/validation';

import { CookingConflict, type CookingPreview } from './deductions';
import { type Change, trackOperation } from './syncChanges';

export async function reserveCooking(db: Database, preview?: CookingPreview) {
  if (preview) {
    const matches = await db.getFirstAsync('SELECT 1 FROM sync_profile WHERE id = ?', preview.profileId);
    if (!matches || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(preview.requestId)) {
      throw new CookingConflict('Review cooking in the current kitchen.');
    }
  }
  const requestId = preview?.requestId ?? uuid.v4();
  const eventKey = uuid.v4();
  const operationId = uuid.v4();
  // Never cascade this reservation on history deletion or undo.
  await db.runAsync('INSERT INTO cooking_requests(request_id, event_sync_id, operation_id) VALUES (?, ?, ?)',
    requestId, eventKey, operationId);
  return { requestId, eventKey, operationId };
}

export async function trackCooking(
  db: Database, eventId: number, identity: Awaited<ReturnType<typeof reserveCooking>>,
  input: CookingInput, cookedAt: number,
) {
  const { eventKey, requestId, operationId } = identity;
  const dishes = await db.getAllAsync<{ recipeId: string; categoryId: string; name: string; categoryName: string }>(
    `SELECT recipe_sync_id AS recipeId, category_sync_id AS categoryId, recipe_name AS name,
            category_name AS categoryName FROM cooking_event_recipes WHERE event_id = ? ORDER BY recipe_sync_id`, eventId,
  );
  const rows = await db.getAllAsync<{
    ingredientId: string; amount: string; unit: string; stockUnit: string | null; before: number; after: number;
  }>(
    `SELECT ingredient_sync_id AS ingredientId, used_amount AS amount, used_unit AS unit,
            stock_unit AS stockUnit, quantity_before AS before, quantity_after AS after
     FROM cooking_deductions WHERE event_id = ? ORDER BY ingredient_sync_id`, eventId,
  );
  const deductions = rows.map(({ before, after, ...row }) =>
    ({ ...row, before: quantityText(before), after: quantityText(after) }));
  const changes: Change[] = [{ kind: 'event', key: eventKey, action: 'create' }];
  for (const dish of dishes) changes.push({ kind: 'recipe', key: dish.recipeId, action: 'reference' });
  for (const row of deductions) changes.push({ kind: 'stock', key: row.ingredientId, action: 'update' });
  const { kind, source, surprise, categoryFiltered } = input;
  await trackOperation(db, 'cook', changes, {
    eventId: eventKey, requestId, cookedAt, kind, source, surprise, categoryFiltered, dishes, deductions,
  }, { id: operationId, requestId, holdUntil: cookedAt + undoWindowMs });
}

export async function cancelCooking(db: Database, eventId: number, key: string, requestId: string, now: number) {
  if (await db.getFirstAsync("SELECT 1 FROM sync_profile WHERE mode = 'account'")) {
    const cancelled = await db.runAsync(
      "DELETE FROM sync_outbox WHERE command = 'cook' AND request_id = ? AND attempts = 0 AND hold_until > ?",
      requestId, now,
    );
    if (!cancelled.changes) throw new CookingConflict('The time to undo has passed.');
  }
  const changes: Change[] = [{ kind: 'event', key, action: 'delete' }];
  const rows = await db.getAllAsync<{ ingredient_sync_id: string }>(
    'SELECT ingredient_sync_id FROM cooking_deductions WHERE event_id = ?', eventId,
  );
  for (const row of rows) changes.push({ kind: 'stock', key: row.ingredient_sync_id, action: 'update' });
  await trackOperation(db, 'undo', changes, {}, { localOnly: true });
}
