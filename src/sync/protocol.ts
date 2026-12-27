import type { SupabaseClient } from '@supabase/supabase-js';

import type { Account } from '@/database/syncProfile';
import type { Delivery, Receipt } from '@/repositories/syncQueue';

type Values = {
  category: { name: string; isDefault: boolean };
  ingredient: { name: string };
  stock: { quantity: string | null; unit: string | null };
  staple: { enabled: boolean };
  recipe: { name: string; instructions: string | null; categoryId: string;
    ingredients: { ingredientId: string; quantity: string | null; unit: string }[] };
  event: { requestId: string; cookedAt: number; kind: string; source: string; surprise: boolean; categoryFiltered: boolean;
    dishes: { recipeId: string; name: string; categoryId: string; categoryName: string }[];
    deductions: { ingredientId: string; amount: string; unit: string; stockUnit: string | null; before: string; after: string }[] };
  favourite: { createdAt: number };
  feedback: { rating: string; updatedAt: number; recipeIds: string[] };
};
export type RemoteRow = { [K in keyof Values]: { kind: K; key: string; version: number; value: Values[K] | null } }[keyof Values];
export type Snapshot = { owner: string; cursor: number; changes: RemoteRow[] };
export type Alias = { local_id: string; cloud_id: string };
export type Rpc = (name: 'kitchen_push' | 'kitchen_pull', args: Record<string, unknown>) => Promise<unknown>;
export class Rejected extends Error {}
export class SessionChanged extends Error {}
export class Unavailable extends Error {}
export class AccessDenied extends Error {}
export class InvalidResponse extends Error {}

// Only log fixed classifications. PostgREST messages, details, hints and
// arbitrary error codes can contain request data.
function diagnose(rpc: Parameters<Rpc>[0], stage: 'session' | 'refresh' | 'rpc' | 'owner' | 'network',
  status?: number, code?: string) {
  if (!__DEV__) return;
  const known = ['42501', 'PGRST301', 'PGRST302', 'PGRST303', 'PGRST202', 'P0001', '23505', '23514'];
  console.warn('[Kitchen sync]', {
    rpc, stage, status: Number.isInteger(status) ? status : undefined,
    code: code && known.includes(code) ? code : undefined,
  });
}

export function transport(client: SupabaseClient, account: Account, signal: AbortSignal): Rpc {
  async function token(name: Parameters<Rpc>[0], request: AbortSignal, previous?: string) {
    // getSession waits for SDK initialization and refreshes expiring tokens.
    // If another tab already renewed this session, reuse the newer token.
    const cached = await client.auth.getSession();
    if (request.aborted) throw new Unavailable();
    const renew = previous && cached.data.session?.user.id === account.ownerId
      && cached.data.session.access_token === previous;
    const stage = renew ? 'refresh' : 'session';
    const { data, error } = renew ? await client.auth.refreshSession() : cached;
    if (signal.aborted) throw new SessionChanged();
    if (error) {
      diagnose(name, stage, error.status);
      if (error.status === 401 || error.code === 'refresh_token_not_found') throw new SessionChanged();
      throw new Unavailable();
    }
    if (!data.session?.access_token || data.session.user.id !== account.ownerId) {
      diagnose(name, stage);
      throw new SessionChanged();
    }
    return data.session.access_token;
  }

  return async (name, args) => {
    if (signal.aborted) throw new SessionChanged();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort);
    const timeout = setTimeout(abort, 25_000);
    // Session lookup and refresh can stall before fetch sees an AbortSignal.
    // End the wait even when the SDK cannot cancel the underlying work.
    const interrupted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => {
        reject(signal.aborted ? new SessionChanged() : new Unavailable());
      }, { once: true });
    });
    async function request() {
      const access = await token(name, controller.signal);
      // Pin the checked session for this request, even if another tab signs in.
      const send = async (bearer: string) => {
        if (controller.signal.aborted) throw new Unavailable();
        try {
          return await client.rpc(name, args)
            .setHeader('Authorization', 'Bearer ' + bearer).abortSignal(controller.signal);
        } catch {
          if (!signal.aborted) diagnose(name, 'network');
          throw new Unavailable();
        }
      };
      let response = await send(access);
      // Retry only a rejected JWT, once. A database privilege error (42501)
      // is also reported as HTTP 401/403, even with a valid session.
      const rejectedToken = (status: number, code?: string) =>
        status === 401 && (code === 'PGRST301' || code === 'PGRST303');
      if (!controller.signal.aborted && rejectedToken(response.status, response.error?.code)) {
        response = await send(await token(name, controller.signal, access));
      }
      if (signal.aborted) throw new SessionChanged();
      if (!response.error) return response.data;
      const { status, error: { code } } = response;
      diagnose(name, 'rpc', status, code);
      if (rejectedToken(status, code)) throw new SessionChanged();
      if (code === '42501' || status === 401 || status === 403) throw new AccessDenied();
      // Only definite database rejections are safe to resolve. An ambiguous
      // timeout may already have committed and must retry the same operation.
      if (/^(P0001|P0002|22[A-Z0-9]{3}|23[A-Z0-9]{3})$/.test(code)) {
        throw new Rejected(code);
      }
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) throw new InvalidResponse();
      throw new Unavailable();
    }
    try {
      return await Promise.race([request(), interrupted]);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
  };
}

// Translate structural seed references only. Never rewrite names, instructions,
// historical recipe UUIDs or user-entered text that happens to look like an ID.
function translate<T>(input: T, ids: Map<string, string>): T {
  return JSON.parse(JSON.stringify(input, (field, value) => {
    if (field === 'photoId') return undefined;
    return ['key', 'categoryId', 'ingredientId'].includes(field) ? ids.get(value) ?? value : value;
  }));
}

export function protocol(rpc: Rpc, account: Account, aliases: Alias[], signal: AbortSignal) {
  const cloud = new Map(aliases.map(a => [a.local_id, a.cloud_id]));
  const local = new Map(aliases.map(a => [a.cloud_id, a.local_id]));
  function verify(name: Parameters<Rpc>[0], owner: string | undefined) {
    if (signal.aborted) throw new SessionChanged();
    if (owner !== account.ownerId) {
      diagnose(name, 'owner');
      throw new InvalidResponse();
    }
  }
  return {
    async pull(cursor: number) {
      const response = await rpc('kitchen_pull', { p_account: account.ownerId, p_cursor: cursor }) as Snapshot;
      verify('kitchen_pull', response?.owner);
      const seen = new Set<string>();
      if (!Number.isSafeInteger(response.cursor) || response.cursor < Math.max(1, cursor)
        || !Array.isArray(response.changes) || (response.cursor > cursor &&
          !response.changes.some(c => c.version === response.cursor))) throw new Error('Invalid cursor');
      for (const { key, version, kind, value } of response.changes) {
        const label = kind + ':' + key;
        if (!['category','ingredient','recipe','stock','staple','favourite','feedback','event'].includes(kind)
          || typeof key !== 'string' || !key || seen.has(label) || !Number.isSafeInteger(version)
          || version <= cursor || version > response.cursor || typeof value !== 'object') throw new Error('Invalid change');
        seen.add(label);
      }
      return translate(response, local);
    },
    async push(delivery: Delivery) {
      const args = translate({
        p_account: account.ownerId, p_id: delivery.operationId, p_command: delivery.command,
        p_payload: JSON.parse(delivery.payload),
        p_keys: delivery.keys.filter(k => k.kind !== 'photo')
          .map(({ kind, key, action, expectedVersion }) => ({ kind, key, action, expectedVersion })),
      }, cloud);
      const reply = await rpc('kitchen_push', args) as { owner: string; id: string; versions: Receipt[] };
      verify('kitchen_push', reply?.owner);
      if (reply.id !== delivery.operationId || !Array.isArray(reply.versions)) throw new Error('Invalid receipt');
      return translate(reply.versions, local);
    },
  };
}
