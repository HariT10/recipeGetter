// Only the Expo SQLite calls used by the data layer. Tests supply a Node SQLite connection.
export type SqlValue = string | number | null;

export interface Database {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: SqlValue[]): Promise<{ changes: number; lastInsertRowId: number }>;
  getFirstAsync<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
}

// A transaction on a shared connection would otherwise include unrelated async queries.
const pending = new WeakMap<Database, Promise<void>>();

export function withConnection<T>(db: Database, task: () => Promise<T>): Promise<T> {
  const previous = pending.get(db) ?? Promise.resolve();
  const result = previous.then(task);
  // The caller receives the original error. Later requests can still run.
  pending.set(db, result.then(() => undefined, () => undefined));
  return result;
}

export function transaction<T>(db: Database, task: () => Promise<T>): Promise<T> {
  return withConnection(db, async () => {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await task();
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      // An interrupted SQLite statement may already have rolled back.
      await db.execAsync('ROLLBACK').catch(() => undefined);
      throw error;
    }
  });
}
