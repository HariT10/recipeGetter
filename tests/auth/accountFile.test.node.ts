import { expect, jest, test } from '@jest/globals';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { accountFile } from '@/database/accountFile';
import { databaseName, initializeAccountDatabase, initializeDatabase } from '@/database/migrations';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from '../database/nodeDatabase';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
  digestStringAsync: async (_algorithm: string, value: string, options?: { encoding: 'base64' }) =>
    jest.requireActual<typeof import('node:crypto')>('node:crypto').createHash('sha256').update(value).digest(options?.encoding ?? 'hex'),
}));

test('web paths fit Expo SQLite including journal suffix, native filenames remain unchanged', async () => {
  expect(databaseName).toBe('recipe-getter.db');
  for (let index = 0; index < 20; index++) {
    const account = { projectId: 'https://one.example.org', ownerId: String(index) };
    const digest = createHash('sha256').update(JSON.stringify([account.projectId, account.ownerId])).digest();
    const web = await accountFile(account, 'web');
    expect(web).toBe(`rg-${digest.toString('base64url')}.db`);
    expect(Buffer.byteLength('./' + web + '-journal')).toBeLessThanOrEqual(64);
    expect(await accountFile(account, 'native')).toBe(`recipe-getter-${digest.toString('hex')}.db`);
  }
});

test.each(['native', 'web'] as const)('%s keeps guest, owners and projects isolated across reopens', async (platform) => {
  const alice = { ownerId: 'alice', projectId: 'https://one.example.org' };
  const bob = { ...alice, ownerId: 'bob' };
  const other = { ...alice, projectId: 'https://two.example.org' };
  const names = [databaseName, ...await Promise.all([alice, bob, other].map((owner) => accountFile(owner, platform)))];
  expect(new Set(names).size).toBe(4);
  expect(await accountFile({ projectId: alice.projectId, ownerId: alice.ownerId }, platform)).toBe(names[1]);
  await expect(accountFile({ ...alice, ownerId: '' }, platform)).rejects.toThrow();
  const directory = mkdtempSync(join(tmpdir(), 'recipe-accounts-'));
  const files = names.map((name) => join(directory, name));
  const owners = [null, alice, bob, other];
  try {
    for (const [index, owner] of owners.entries()) {
      const db = new NodeDatabase(files[index]);
      try {
        if (owner) await initializeAccountDatabase(db, owner);
        else await initializeDatabase(db);
        expect(await recipes.list(db)).toEqual([]);
        await recipes.create(db, {
          name: 'Dish ' + index, categoryId: 1, ingredients: [{ name: 'rice', quantity: 1, unit: 'cup' }],
        });
      } finally {
        db.sqlite.close();
      }
    }
    for (const [index, owner] of owners.entries()) {
      const db = new NodeDatabase(files[index]);
      try {
        if (owner) await initializeAccountDatabase(db, owner);
        else await initializeDatabase(db);
        await expect(initializeAccountDatabase(db, owner === alice ? bob : alice)).rejects.toThrow();
        expect((await recipes.list(db)).map((dish) => dish.name)).toEqual(['Dish ' + index]);
      } finally {
        db.sqlite.close();
      }
    }
  } finally {
    for (const path of files) unlinkSync(path);
    rmdirSync(directory);
  }
});
