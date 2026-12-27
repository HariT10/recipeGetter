import { uuid } from 'expo';

import { type Database, withConnection } from '@/database/connection';
import { type CookingLine, reviewDeductions, type UsageEdits } from '@/domain/deductions';
import type { Unit } from '@/domain/models';
import { type CookingInput, validateTarget } from '@/domain/personalization';
import { parseDecimal, quantityText } from '@/domain/validation';

export class CookingConflict extends Error {}

export interface CookingPreview {
  requestId: string;
  profileId: string;
  lines: CookingLine[];
}

export interface Confirmation {
  preview: CookingPreview;
  // Only an explicit deduction request supplies edits, even if none were needed.
  deductions?: UsageEdits;
}

function readLines(db: Database, ids: readonly number[]) {
  return db.getAllAsync<CookingLine>(
    `SELECT r.recipe_id AS recipeId, r.ingredient_id AS ingredientId, i.name, r.quantity, r.unit,
            s.ingredient_id IS NOT NULL AS stocked, s.quantity AS available, s.unit AS stockUnit,
            s.revision, COALESCE(p.enabled, 0) AS staple
     FROM recipe_ingredients r JOIN ingredients i ON i.id = r.ingredient_id
     LEFT JOIN inventory s ON s.ingredient_id = r.ingredient_id
     LEFT JOIN pantry_staples p ON p.ingredient_id = r.ingredient_id
     WHERE r.recipe_id IN (${ids.map(() => '?').join(',')})
     ORDER BY r.recipe_id, r.ingredient_id`, ...ids,
  );
}

export function previewCooking(db: Database, input: CookingInput): Promise<CookingPreview> {
  return withConnection(db, async () => {
    validateTarget(input);
    const profile = await db.getFirstAsync<{ id: string }>('SELECT id FROM sync_profile');
    if (!profile) throw new Error('Could not prepare cooking.');
    const lines = input.source === 'quick' ? [] : await readLines(db, input.recipeIds);
    return { requestId: uuid.v4(), profileId: profile.id, lines };
  });
}

// Called only inside the cooking event's BEGIN IMMEDIATE transaction. Rebuild
// from current recipe lines and stock rather than trusting submitted balances.
export async function deductInTransaction(
  db: Database, eventId: number, input: CookingInput, preview: CookingPreview, edits: UsageEdits,
) {
  if (input.source === 'quick') throw new Error('Quick Select cannot update inventory.');
  const lines = await readLines(db, input.recipeIds);
  if (JSON.stringify(lines) !== JSON.stringify(preview.lines)) {
    throw new CookingConflict('Your recipe or stock changed. Review the latest amounts before confirming.');
  }
  const plan = reviewDeductions(lines, edits);
  if (!plan.canDeduct) throw new Error('Check the amounts before deducting.');
  for (const row of plan.deductions) {
    const result = await db.runAsync(
      'UPDATE inventory SET quantity = ? WHERE ingredient_id = ? AND quantity = ? AND unit IS ?',
      row.remaining, row.ingredientId, row.available, row.stockUnit,
    );
    if (result.changes !== 1) throw new CookingConflict('Stock changed. Review the latest amounts.');
    // Preserve exact aggregated totals. Edited amounts must match the
    // numeric precision used to compute the reviewed balance.
    const used = edits[row.key]?.amount === undefined ? row.used : quantityText(parseDecimal(row.used)!);
    const saved = await db.runAsync(
      `INSERT INTO cooking_deductions
         (event_id, ingredient_id, used_amount, used_unit, stock_unit, quantity_before, quantity_after,
          stock_revision, ingredient_sync_id)
       SELECT ?, s.ingredient_id, ?, ?, s.unit, ?, s.quantity, s.revision, i.sync_id
       FROM inventory s JOIN ingredients i ON i.id = s.ingredient_id WHERE s.ingredient_id = ?`,
      eventId, used, row.unit, row.available, row.ingredientId,
    );
    if (saved.changes !== 1) throw new Error('Could not save the deduction.');
  }
}

export async function restoreInTransaction(db: Database, eventId: number) {
  const changes = await db.getAllAsync<{
    ingredientId: number; before: number; after: number; unit: Unit | null; revision: string;
  }>(
    `SELECT ingredient_id AS ingredientId, quantity_before AS before, quantity_after AS after,
            stock_unit AS unit, stock_revision AS revision
     FROM cooking_deductions WHERE event_id = ? ORDER BY ingredient_id`, eventId,
  );
  for (const row of changes) {
    const result = await db.runAsync(
      `UPDATE inventory SET quantity = ?
       WHERE ingredient_id = ? AND quantity = ? AND unit IS ? AND revision = ?`,
      row.before, row.ingredientId, row.after, row.unit, row.revision,
    );
    if (result.changes !== 1) {
      throw new CookingConflict('Stock changed since cooking. Nothing was undone. Check My Kitchen.');
    }
  }
}
