import { type Database, transaction, withConnection } from '@/database/connection';
import { photoFiles } from '@/utils/photoFiles';

export const jpegUri = (data: string) => 'data:image/jpeg;base64,' + data;

function usesNativeFiles(db: Database & { databasePath?: string }) {
  return photoFiles.native && !!db.databasePath && db.databasePath !== ':memory:';
}

export function readPhoto(db: Database, id: number) {
  return withConnection(db, async () => {
    const row = await db.getFirstAsync<{ key: string; jpeg: string | null }>(
      'SELECT file_key AS key, jpeg FROM recipe_photos WHERE recipe_id = ?', id);
    if (!row) return null;
    if (row.jpeg) return jpegUri(row.jpeg);
    return usesNativeFiles(db) ? photoFiles.uri(row.key) : null;
  });
}

async function discardUnused(db: Database, key: string) {
  try {
    await withConnection(db, async () => {
      if (!await db.getFirstAsync('SELECT 1 FROM recipe_photos WHERE file_key = ?', key)) photoFiles.remove(key);
    });
  } catch {
    // A cleanup failure cannot undo a committed recipe or justify deleting an unchecked file.
  }
}

// Undefined preserves a photo. Null removes it. A replacement always gets a new private key.
export async function recipeWrite<T>(
  db: Database, id: number | undefined, photo: string | null | undefined, write: () => Promise<T>,
) {
  if (photo === undefined) return transaction(db, write);
  let oldKey: string | undefined;
  let newKey: string | undefined;
  const files = usesNativeFiles(db);
  try {
    const result = await transaction(db, async () => {
      if (id !== undefined) {
        oldKey = (await db.getFirstAsync<{ key: string }>(
          'SELECT file_key AS key FROM recipe_photos WHERE recipe_id = ?', id))?.key;
      }
      const result = await write();
      if (result === false) return result;
      const recipeId = id ?? Number(result);
      await db.runAsync('DELETE FROM recipe_photos WHERE recipe_id = ?', recipeId);
      if (photo !== null) {
        if (!/^\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)) throw new Error('Invalid JPEG.');
        const key = await db.getFirstAsync<{ value: string }>('SELECT hex(randomblob(16)) AS value');
        if (!key) throw new Error('Cannot allocate photo.');
        newKey = key.value;
        if (files) photoFiles.write(newKey, photo);
        await db.runAsync('INSERT INTO recipe_photos (recipe_id, file_key, jpeg) VALUES (?, ?, ?)',
          recipeId, newKey, files ? null : photo);
      }
      return result;
    });
    if (files && oldKey) await discardUnused(db, oldKey);
    return result;
  } catch (error) {
    if (files && newKey) await discardUnused(db, newKey);
    throw error;
  }
}
