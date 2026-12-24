/// <reference types="node" />

import { DatabaseSync } from 'node:sqlite';

import type { Database, SqlValue } from '@/database/connection';

// Adapt Expo's async method signatures only. Node's SQLite engine executes the SQL,
// including the actual transactions, migrations, constraints and cascades.
export class NodeDatabase implements Database {
  readonly sqlite: DatabaseSync;

  constructor(path = ':memory:') {
    // Do not let Node's default hide a missing PRAGMA in the app.
    this.sqlite = new DatabaseSync(path, { enableForeignKeyConstraints: false });
  }

  async execAsync(sql: string) {
    this.sqlite.exec(sql);
  }

  async runAsync(sql: string, ...params: SqlValue[]) {
    const result = this.sqlite.prepare(sql).run(...params);
    return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
  }

  async getFirstAsync<T>(sql: string, ...params: SqlValue[]) {
    return (this.sqlite.prepare(sql).get(...params) as T | undefined) ?? null;
  }

  async getAllAsync<T>(sql: string, ...params: SqlValue[]) {
    return this.sqlite.prepare(sql).all(...params) as T[];
  }
}
