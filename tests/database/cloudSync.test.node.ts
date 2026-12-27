import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initializeAccountDatabase, initializeDatabase, initializeDemoDatabase, migrations } from '@/database/migrations';
import { categories } from '@/repositories/categories';
import { cookingHistory } from '@/repositories/cookingHistory';
import { previewCooking } from '@/repositories/deductions';
import { ingredients } from '@/repositories/ingredients';
import { inventory } from '@/repositories/inventory';
import { pantryStaples } from '@/repositories/pantryStaples';
import { readPhoto } from '@/repositories/photos';
import { favourites, feedback } from '@/repositories/preferences';
import { recipes } from '@/repositories/recipes';
import { resolveConflict } from '@/sync/conflicts';
import { AccessDenied, InvalidResponse, Rejected, type Rpc, SessionChanged } from '@/sync/protocol';
import { status, synchronize } from '@/sync/worker';

import { localRpc } from '../postgres/localRpc';
import { NodeDatabase } from './nodeDatabase';

let a: NodeDatabase;
let b: NodeDatabase;
let dir: string;
let file: string;
let account: { projectId: string; ownerId: string };
let rpc: Rpc;
const signal = new AbortController().signal;
const sync = (db: NodeDatabase, call = rpc) => synchronize(db, account, call, signal, true);
const dish = { kind: 'dish', source: 'recipe', surprise: false, categoryFiltered: false, recipeIds: [1] } as const;
const rice = { name: 'rice', quantity: 1, unit: 'cup' } as const;
const recipe = { name: 'Pilaf', ingredients: [rice], categoryId: 1, instructions: "Don't stir." };

// Small deterministic server double for the ordinary Jest run. The same
// device tests also run against the real PostgreSQL RPCs with RG_TEST_SOCKET.
function mockServer(): Rpc {
  let cursor = 1;
  const rows = new Map<string, { kind: string; key: string; value: unknown; version: number }>();
  const receipts = new Map<unknown, unknown>();
  const seed = '00000000-0000-4000-8000-000000000001';
  rows.set('category'+seed, { key: seed, kind: 'category', version: 1, value: { name: 'Base', isDefault: true } });
  return async (name, args) => {
    const owner = account.ownerId;
    if (name === 'kitchen_pull') {
      return { owner, cursor, changes: [...rows.values()].filter(r => r.version > Number(args.p_cursor)) };
    }
    const id = args.p_id;
    if (receipts.has(id)) return receipts.get(id);
    const keys = args.p_keys as { kind: string; key: string; expectedVersion: number; action: string }[];
    for (const k of keys) {
      const previous = rows.get(k.kind+k.key)?.version ?? (k.key.startsWith('00000000-') ? 1 : 0);
      if (k.expectedVersion !== previous) throw new Rejected('P0001');
    }
    const p = args.p_payload as { value: object; deductions: { ingredientId: string; after: string; stockUnit: string }[] };
    cursor++;
    const versions = keys.filter(k => k.action !== 'reference').map(({ kind, key, action }) => {
      let value: unknown = action === 'delete' ? null : p.value;
      if (args.p_command === 'cook') {
        const deduction = p.deductions.find(d => d.ingredientId === key);
        value = deduction ? { quantity: deduction.after, unit: deduction.stockUnit } : p;
      }
      rows.set(kind+key, { kind, key, value, version: cursor });
      return { kind, key, version: cursor };
    });
    const reply = { id, owner, versions };
    receipts.set(id, reply);
    return reply;
  };
}

beforeEach(async () => {
  account = { projectId: 'local', ownerId: randomUUID() };
  dir = mkdtempSync(join(tmpdir(), 'rg-cloud-'));
  file = join(dir, 'device.db');
  a = new NodeDatabase(file);
  b = new NodeDatabase();
  await initializeAccountDatabase(a, account);
  await initializeAccountDatabase(b, account);
  const socket = process.env.RG_TEST_SOCKET;
  rpc = socket ? localRpc(socket, account.ownerId) : mockServer();
});
afterEach(() => {
  a.sqlite.close();
  b.sqlite.close();
  unlinkSync(file);
  rmdirSync(dir);
});

test('no network for guest, demo or mismatched profile, and no late account response applies', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const request = jest.fn(rpc);
  const guest = new NodeDatabase();
  const demo = Object.assign(new NodeDatabase(), { databasePath: ':memory:' });
  try {
    await initializeDatabase(guest);
    await initializeDemoDatabase(demo);
    for (const db of [guest, demo]) await expect(sync(db, request)).rejects.toThrow(/profile/);
    await expect(synchronize(a, { ...account, ownerId: randomUUID() }, request, signal)).rejects.toThrow(/profile/);
    expect(request).not.toHaveBeenCalled();
    await expect(sync(a, async () => ({ owner: randomUUID() }))).rejects.toBeInstanceOf(InvalidResponse);
    const stop = new AbortController();
    await expect(synchronize(a, account, async (...params) => {
      const response = await rpc(...params);
      stop.abort();
      return response;
    }, stop.signal)).rejects.toBeInstanceOf(SessionChanged);
    expect((await status(a, account)).last).toBeNull();
  } finally {
    jest.restoreAllMocks();
    guest.sqlite.close();
    demo.sqlite.close();
  }
});

test('a denied first pull preserves the entire outbox and the next sync drains it once', async () => {
  await recipes.create(a, recipe);
  const commands = () => a.getAllAsync('SELECT * FROM sync_outbox ORDER BY sequence');
  const queued = await commands();
  expect(queued).toHaveLength(2);
  await expect(sync(a, async () => { throw new AccessDenied(); })).rejects.toBeInstanceOf(AccessDenied);
  expect(await commands()).toEqual(queued);
  expect(await status(a, account)).toMatchObject({ pending: 2, conflict: null, last: null });
  await sync(a);
  expect(await commands()).toEqual([]);
  await sync(a);
  await sync(b);
  expect(await recipes.list(b)).toMatchObject([{ name: 'Pilaf' }]);
});

test('failed push, restart, seed mapping, stock move, recipe update and tombstones converge without photo transfer', async () => {
  await sync(a);
  const side = await categories.create(a, 'Sides');
  await recipes.create(a, { ...recipe, categoryId: side }, '/9j/AA==');
  await pantryStaples.update(a, { ingredientId: 1, enabled: false });
  await inventory.saveByName(a, rice);
  await favourites.set(a, 1, true, 21);
  await feedback.set(a, dish, 'like', 22);
  await expect(sync(a, async () => { throw new Error('lost'); })).rejects.toThrow('lost');
  const pending = await status(a, account);
  expect(pending.ready).toBeGreaterThan(Date.now());
  a.sqlite.close();
  a = new NodeDatabase(file);
  await initializeAccountDatabase(a, account);
  const request = jest.fn(rpc);
  await sync(a, request);
  expect(JSON.stringify(request.mock.calls)).not.toMatch(/photoId|jpeg|\/9j\/|file_key/);
  expect((await status(a, account)).pending).toBe(0);
  expect(await sync(b)).toBe(true);
  expect(await recipes.get(b, 1)).toMatchObject({ name: 'Pilaf', instructions: recipe.instructions });
  expect(await categories.get(b, 4)).toMatchObject({ name: 'Sides' });
  expect(await pantryStaples.get(b, 1)).toMatchObject({ enabled: false });
  expect(await readPhoto(b, 1)).toBeNull();
  expect(await favourites.list(b)).toEqual([{ recipeId: 1, createdAt: 21 }]);
  expect(await feedback.list(b)).toMatchObject([{ rating: 'like', updatedAt: 22 }]);
  await recipes.update(b, 1, { ...recipe, name: 'Edited', ingredients: [{ name: 'salt', unit: 'To taste', quantity: null }] });
  await inventory.saveByName(b, { name: 'beans', quantity: null, unit: null }, 8);
  await categories.remove(b, 4);
  await sync(b);
  await sync(a);
  expect(await readPhoto(a, 1)).toContain('/9j/AA==');
  expect(await recipes.get(a, 1)).toMatchObject({ name: 'Edited', categoryId: 1, ingredients: [{ unit: 'To taste' }] });
  expect(await categories.get(a, 4)).toBeNull();
  expect(await inventory.get(a, 8)).toBeNull();
  expect(await inventory.get(a, 9)).toMatchObject({ quantity: null });
  await recipes.remove(b, 1);
  await sync(b);
  await sync(a);
  expect(await recipes.list(a)).toEqual([]);
  expect(await feedback.list(a)).toEqual([]);
  expect(await favourites.list(a)).toEqual([]);
  expect(await sync(a)).toBe(false);
  expect((await status(a, account)).pending).toBe(0);
});

test('concurrent edits keep the provisional value, then explicitly reissue a reviewed edit with a new ID', async () => {
  await inventory.saveByName(a, rice);
  await sync(a);
  await sync(b);
  await inventory.adjust(a, 8, 1);
  await inventory.adjust(b, 8, -1);
  await sync(a);
  const calls = jest.fn(rpc);
  await sync(b, calls);
  const review = (await status(b, account)).conflict!;
  expect(review.canKeep).toBe(true);
  expect(await inventory.get(b, 8)).toMatchObject({ quantity: 0.75 });
  await resolveConflict(b, account, review, 'mine');
  await sync(b, calls);
  expect(calls.mock.calls.filter(([method]) => method === 'kitchen_push')[1][1].p_id).not.toBe(review.operation);
  await sync(a);
  expect(await inventory.get(a, 8)).toMatchObject({ quantity: 0.75 });
});

test('ambiguous cook delivery reuses the receipt, never deducts twice, and restores historical IDs after deletion', async () => {
  await inventory.saveByName(a, { ...rice, quantity: 1, unit: 'L' });
  await recipes.create(a, recipe);
  await sync(a);
  const preview = await previewCooking(a, dish);
  await cookingHistory.record(a, dish, 10, { preview, deductions: {} });
  const ids: unknown[] = [];
  const lossy: Rpc = async (name, args) => {
    const result = await rpc(name, args);
    if (name === 'kitchen_push') {
      ids.push(args.p_id);
      if (ids.length === 1) throw new Error('lost reply');
    }
    return result;
  };
  await expect(sync(a, lossy)).rejects.toThrow('lost reply');
  await sync(a, lossy);
  expect(ids).toEqual([ids[0], ids[0]]);
  await recipes.remove(a, 1);
  await sync(a);
  await sync(b);
  expect(await cookingHistory.list(b)).toMatchObject([{ dishes: [{ name: 'Pilaf' }] }]);
  expect(await inventory.get(b, 8)).toMatchObject({ quantity: 0.75 });
  expect(await b.getFirstAsync('SELECT quantity_after FROM cooking_deductions')).toEqual({ quantity_after: 0.75 });
  expect(await recipes.create(b, recipe)).toBeGreaterThan(1);
  await cookingHistory.remove(b, 1);
  await sync(b);
  await sync(a);
  expect(await cookingHistory.list(a)).toEqual([]);
  expect(await inventory.get(a, 8)).toMatchObject({ quantity: 0.75 });
});

test('stale cook and dependent stock edit are archived on explicit cloud choice, independent edits survive', async () => {
  await inventory.saveByName(a, { ...rice, quantity: 4 });
  await recipes.create(a, recipe);
  await sync(a);
  await sync(b);
  await inventory.adjust(a, 8, 1);
  await sync(a);
  await cookingHistory.record(b, dish, 10, { preview: await previewCooking(b, dish), deductions: {} });
  await inventory.adjust(b, 8, 1);
  await categories.create(b, 'Other');
  await sync(b);
  const review = (await status(b, account)).conflict!;
  expect(review).toMatchObject({ canKeep: false, count: 2 });
  await expect(resolveConflict(b, account, review, 'mine')).rejects.toThrow();
  await resolveConflict(b, account, review, 'cloud');
  expect(await b.getAllAsync('SELECT * FROM sync_drafts')).toHaveLength(2);
  expect(await cookingHistory.list(b)).toEqual([]);
  expect(await inventory.get(b, 8)).toMatchObject({ quantity: 4.25 });
  await sync(b);
  await sync(a);
  expect(await categories.get(a, 4)).toMatchObject({ name: 'Other' });
});

test('a local write during pull prevents cursor advance and malformed deltas roll back as a unit', async () => {
  await categories.create(a, 'Shared');
  await sync(a);
  await sync(b, async (...args) => {
    const result = await rpc(...args);
    await ingredients.create(b, 'lime');
    return result;
  });
  expect((await status(b, account)).pending).toBe(1);
  await sync(b);
  expect(await ingredients.findByName(b, 'lime')).toBeTruthy();
  const before = await b.getFirstAsync<{ server_cursor: number }>('SELECT server_cursor FROM sync_profile');
  const cursor = before!.server_cursor + 1;
  await expect(sync(b, async () => ({ owner: account.ownerId, cursor, changes: [
    { kind: 'ingredient', key: randomUUID(), value: { name: 'test' }, version: cursor },
    { kind: 'stock', key: randomUUID(), value: { quantity: '1', unit: 'g' }, version: cursor },
  ] }))).rejects.toThrow();
  expect(await ingredients.findByName(b, 'test')).toBeNull();
  expect(await b.getFirstAsync('SELECT server_cursor FROM sync_profile')).toEqual(before);
});

test('deletion beats a stale recipe edit without silently resurrecting it or losing its proposal', async () => {
  await recipes.create(a, recipe);
  await sync(a);
  await sync(b);
  await recipes.remove(a, 1);
  await sync(a);
  await recipes.update(b, 1, { ...recipe, name: 'Local proposal' });
  await sync(b);
  const conflict = (await status(b, account)).conflict!;
  expect(conflict.canKeep).toBe(false);
  expect((await recipes.get(b, 1))?.name).toBe('Local proposal');
  await resolveConflict(b, account, conflict, 'cloud');
  await sync(b);
  expect(await recipes.list(b)).toEqual([]);
  expect(await b.getFirstAsync("SELECT json_extract(payload, '$.value.name') AS name FROM sync_drafts"))
    .toEqual({ name: 'Local proposal' });
});

test('the undo deadline blocks a manual push and cancellation never reaches the server', async () => {
  await inventory.saveByName(a, { ...rice, quantity: 2 });
  await recipes.create(a, recipe);
  await sync(a);
  const now = Date.now();
  const event = await cookingHistory.record(a, dish, now, { preview: await previewCooking(a, dish), deductions: {} });
  const spy = jest.fn(rpc);
  await sync(a, spy);
  expect(spy).not.toHaveBeenCalled();
  expect(await cookingHistory.undo(a, event, now + 10)).toBe(true);
  await sync(a);
  await sync(b);
  expect(await cookingHistory.list(b)).toEqual([]);
  expect((await inventory.get(b, 8))?.quantity).toBe(2);
});

test('two workers sharing one SQLite connection cannot simultaneously send the same leased operation', async () => {
  await sync(a);
  await categories.create(a, 'Only once');
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const sending = new Promise<void>(resolve => { started = resolve; });
  const spy = jest.fn<Rpc>(async (name, args) => {
    if (name === 'kitchen_push') { started(); await delay; }
    return rpc(name, args);
  });
  const first = sync(a, spy);
  await sending;
  await sync(a, spy);
  release();
  await first;
  expect(spy.mock.calls.filter(([name]) => name === 'kitchen_push')).toHaveLength(1);
  expect((await status(a, account)).pending).toBe(0);
});

test('a stale review cannot discard edits made after the user saw it', async () => {
  await inventory.saveByName(a, rice);
  await sync(a);
  await sync(b);
  await inventory.adjust(a, 8, 1);
  await inventory.adjust(b, 8, -1);
  await sync(a);
  await sync(b);
  const old = (await status(b, account)).conflict!;
  await inventory.adjust(b, 8, -1);
  await expect(resolveConflict(b, account, old, 'cloud')).rejects.toThrow(/latest/);
  expect((await status(b, account)).pending).toBe(2);
  expect((await inventory.get(b, 8))?.quantity).toBe(0.5);
});

test('an offline v8 account upgrades with the original UUIDs, payloads, dependencies and disabled starter staples', async () => {
  const previous = new NodeDatabase();
  try {
    await previous.execAsync('PRAGMA foreign_keys=ON');
    for (const migrate of migrations.slice(0, 8)) await migrate(previous, { ...account, mode: 'account' });
    await previous.execAsync('PRAGMA user_version=8');
    await pantryStaples.update(previous, { ingredientId: 1, enabled: false });
    await recipes.create(previous, { ...recipe, ingredients: [{ name: 'salt', quantity: null, unit: 'To taste' }] });
    await favourites.set(previous, 1, true, 77);
    const commands = () => previous.getAllAsync('SELECT operation_id,payload FROM sync_outbox ORDER BY sequence');
    const ids = () => previous.getAllAsync('SELECT sync_id FROM ingredients UNION ALL SELECT sync_id FROM recipes');
    const queued = await commands();
    const original = await ids();
    await initializeAccountDatabase(previous, account);
    expect(await commands()).toEqual(queued);
    expect(await ids()).toEqual(original);
    await sync(previous);
    expect(await commands()).toEqual([]);
    await sync(b);
    expect(await ingredients.list(b)).toHaveLength(7);
    expect(await categories.list(b)).toHaveLength(3);
    expect(await pantryStaples.get(b, 1)).toMatchObject({ enabled: false });
    expect((await recipes.get(b, 1))?.ingredients).toEqual([{ ingredientId: 1, quantity: null, unit: 'To taste' }]);
    expect(await favourites.list(b)).toEqual([{ recipeId: 1, createdAt: 77 }]);
  } finally {
    previous.sqlite.close();
  }
});

if (process.env.RG_TEST_SOCKET) {
  test('the real cook RPC rejects a forged remaining balance and rolls back history and inventory together', async () => {
    await inventory.saveByName(a, { ...rice, quantity: 4 });
    await recipes.create(a, recipe);
    await sync(a);
    await cookingHistory.record(a, dish, 10, { preview: await previewCooking(a, dish), deductions: {} });
    await sync(a, async (name, args) => {
      if (args.p_command === 'cook') {
        const payload = args.p_payload as { deductions: { after: string }[] };
        payload.deductions[0].after = '0';
      }
      return rpc(name, args);
    });
    expect((await status(a, account)).conflict?.command).toBe('cook');
    await sync(b);
    expect(await cookingHistory.list(b)).toEqual([]);
    expect((await inventory.get(b, 8))?.quantity).toBe(4);
  });
}

test('the amount uploaded for an edited deduction matches the precision used in the preview', async () => {
  await inventory.saveByName(a, rice);
  await recipes.create(a, recipe);
  await sync(a);
  await cookingHistory.record(a, dish, 10, {
    preview: await previewCooking(a, dish),
    deductions: { '8:ml': { amount: '0.99999999999999999' } },
  });
  expect(await a.getFirstAsync('SELECT used_amount, quantity_after FROM cooking_deductions'))
    .toEqual({ used_amount: '1', quantity_after: 0 });
  await sync(a);
  await sync(b);
  expect(await inventory.get(b, 8)).toMatchObject({ quantity: 0 });
  expect(await status(a, account)).toMatchObject({ pending: 0, conflict: null });
});

test('an adjustment clamped at zero keeps the undo revision and queue intact', async () => {
  await inventory.saveByName(a, rice);
  await recipes.create(a, recipe);
  await sync(a);
  const now = Date.now();
  const event = await cookingHistory.record(a, dish, now, { preview: await previewCooking(a, dish), deductions: {} });
  const before = await status(a, account);
  await inventory.adjust(a, 8, -1);
  expect(await status(a, account)).toEqual(before);
  expect(await cookingHistory.undo(a, event, now + 10)).toBe(true);
  expect(await inventory.get(a, 8)).toMatchObject({ quantity: 1 });
});
