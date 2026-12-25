import { uuid } from 'expo';

import { type Database, transaction, withConnection } from '@/database/connection';
import { photoFiles } from '@/utils/photoFiles';

import { recipeCascades, recipeSnapshot, trackRecipe } from './syncRecipes';

export const jpegUri = (data: string) => 'data:image/jpeg;base64,' + data;

function usesNativeFiles(db: Database & { databasePath?: string }) {
  return photoFiles.native && !!db.databasePath && db.databasePath !== ':memory:';
}

async function photoPrefix(db: Database) {
  const profile = await db.getFirstAsync<{ id: string; mode: string }>('SELECT id, mode FROM sync_profile');
  if (!profile) throw new Error('Missing photo profile.');
  return profile.mode === 'account' ? profile.id + '/' : '';
}

async function ownsFile(db: Database, key: string) {
  return key.slice(0, key.lastIndexOf('/') + 1) === await photoPrefix(db);
}

export function readPhoto(db: Database, id: number) {
  return withConnection(db, async () => {
    const row = await db.getFirstAsync<{ key: string; jpeg: string | null }>(
      'SELECT file_key AS key, jpeg FROM recipe_photos WHERE recipe_id = ?', id);
    if (!row) return null;
    if (row.jpeg) return jpegUri(row.jpeg);
    return usesNativeFiles(db) && await ownsFile(db, row.key) ? photoFiles.uri(row.key) : null;
  });
}

async function discardUnused(db: Database, key: string) {
  try {
    await withConnection(db, async () => {
      const pinned = await db.getFirstAsync(
        'SELECT 1 FROM recipe_photos WHERE file_key = ? UNION ALL SELECT 1 FROM sync_photo_transfers WHERE file_key = ?',
        key, key,
      );
      if (!pinned && await ownsFile(db, key)) photoFiles.remove(key);
    });
  } catch {
    // A cleanup failure cannot undo a committed recipe or justify deleting an unchecked file.
  }
}

// Undefined preserves a photo. Null removes it. A replacement always gets a new private key.
export async function recipeWrite<T>(
  db: Database, id: number | undefined, photo: string | null | undefined, write: () => Promise<T>,
) {
  let oldKey: string | undefined;
  let newKey: string | undefined;
  const files = usesNativeFiles(db);
  try {
    const result = await transaction(db, async () => {
      const before = id === undefined ? null : await recipeSnapshot(db, id);
      const cascades = id !== undefined && photo === null ? await recipeCascades(db, id) : [];
      if (id !== undefined && photo !== undefined) {
        oldKey = (await db.getFirstAsync<{ key: string }>(
          'SELECT file_key AS key FROM recipe_photos WHERE recipe_id = ?', id))?.key;
      }
      const result = await write();
      if (result === false) return result;
      const recipeId = id ?? Number(result);
      if (photo !== undefined) await db.runAsync('DELETE FROM recipe_photos WHERE recipe_id = ?', recipeId);
      if (photo != null) {
        if (!/^\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)) throw new Error('Invalid JPEG.');
        const prefix = await photoPrefix(db);
        newKey = prefix + uuid.v4().replaceAll('-', '').toUpperCase();
        if (files) photoFiles.write(newKey, photo);
        await db.runAsync('INSERT INTO recipe_photos (recipe_id, file_key, jpeg, sync_id) VALUES (?, ?, ?, ?)',
          recipeId, newKey, files ? null : photo, uuid.v4());
      }
      await trackRecipe(db, before, await recipeSnapshot(db, recipeId), cascades);
      return result;
    });
    if (files && oldKey) await discardUnused(db, oldKey);
    return result;
  } catch (error) {
    if (files && newKey) await discardUnused(db, newKey);
    throw error;
  }
}
