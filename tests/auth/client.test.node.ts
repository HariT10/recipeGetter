import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';

import { createAuthClients, type AuthClients } from '@/auth/client';
import { authentication, watchIdentity } from '@/auth/service';
import type { Identity } from '@/auth/session';
import { AccessDenied, SessionChanged, transport as syncTransport, Unavailable } from '@/sync/protocol';

const mockStore = new Map<string, string>();
jest.mock('@/auth/sessionStorage', () => ({
  sessionStorage: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => { mockStore.set(key, value); },
    removeItem: async (key: string) => { mockStore.delete(key); },
  },
}));
jest.mock('@/auth/config', () => ({
  authConfig: () => ({ url: 'https://unit.invalid', key: 'test-only' }),
}));
jest.mock('expo-linking', () => ({ createURL: () => 'recipegetter://auth/callback' }));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async () => 'test-project',
}));

const email = 'cook@example.org';
const id = '12345678-1234-4000-8000-123456789012';
const user = { id, email, email_confirmed_at: '2026-01-01' };
const identity = { email, projectId: 'https://unit.invalid', ownerId: id };
const payload = Buffer.from(JSON.stringify({ sub: id, iss: identity.projectId + '/auth/v1', role: 'authenticated' })).toString('base64url');
const session = {
  user, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
  access_token: 'mock.' + payload + '.mock', refresh_token: 'mock', token_type: 'bearer',
};
const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01' },
});
let clients: AuthClients;
let auth: ReturnType<typeof authentication>;
const requests: string[] = [];
let respond: (path: string, body: Record<string, unknown>, headers: Headers) => Response;
const transport = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = new URL(String(input));
  const path = url.pathname.split('/').pop()!;
  requests.push(path);
  if (['signup', 'recover', 'resend'].includes(path)) {
    if (url.searchParams.get('redirect_to') !== 'recipegetter://auth/callback') return reply({}, 400);
  }
  return respond(path, JSON.parse(String(init?.body || '{}')), new Headers(init?.headers));
};

async function start() {
  const created = await createAuthClients();
  if (!created) throw new Error('No test client');
  clients = created;
  auth = authentication(clients);
  await clients.client.auth.initialize();
}

beforeEach(async () => {
  mockStore.clear();
  requests.length = 0;
  jest.spyOn(globalThis, 'fetch').mockImplementation(transport);
  respond = () => reply(session);
  await start();
});

afterEach(() => {
  auth.dispose();
  jest.restoreAllMocks();
});

test('real SDK with mocked HTTP signs in, refreshes, restores, and signs out locally while offline', async () => {
  await auth.signIn(email, 'sample only');
  expect(await clients.readIdentity()).toEqual(identity);
  const { error } = await clients.client.auth.refreshSession();
  expect(error).toBeNull();
  expect(requests).toEqual(['token', 'token']);
  auth.dispose();
  await start();
  expect(clients.initial).toEqual(identity);
  respond = () => { throw new Error('offline'); };
  await auth.signOut();
  expect(await clients.readIdentity()).toBeNull();
  expect(mockStore.size).toBe(0);
});

test('registration and resend require S256, confirmation uses a one-time verifier and never opens a kitchen', async () => {
  respond = (path, body) => {
    if (path === 'token') return reply(session);
    if (body.code_challenge_method !== 's256') return reply({}, 400);
    return reply(path === 'signup' ? { id, email } : {});
  };
  expect(await auth.register(email, 'sample only')).toBe('verify');
  await auth.resend(email);
  auth.dispose();
  await start();
  expect(await auth.exchange('mock-verification-code')).toBe('confirmed');
  await expect(auth.exchange('mock-verification-code')).rejects.toBeDefined();
  await expect(auth.reset('sample only')).rejects.toBeDefined();
  expect(requests).toEqual(['signup', 'resend', 'token']);
  expect(await clients.readIdentity()).toBeNull();
});

test('recovery requires a server exchange and PASSWORD_RECOVERY before updating a password', async () => {
  await expect(auth.reset('sample only')).rejects.toBeDefined();
  respond = (path) => reply(path === 'recover' ? {} : path === 'user' ? user : session);
  await auth.forgot(email);
  auth.dispose();
  await start();
  expect(await auth.exchange('mock-recovery-code')).toBe('reset');
  expect(await clients.readIdentity()).toBeNull();
  await auth.reset('sample only');
  await expect(auth.reset('sample only')).rejects.toBeDefined();
  expect(requests).toEqual(['recover', 'token', 'user']);
  expect(mockStore.size).toBe(0);
});

test('invalid credentials, unconfirmed users, cancellation and invalid links never authenticate', async () => {
  respond = () => reply({ code: 'invalid_credentials' }, 400);
  await expect(auth.signIn(email, 'sample only')).rejects.toMatchObject({ code: 'invalid_credentials' });
  respond = () => reply({ code: 'email_not_confirmed' }, 400);
  expect(await auth.signIn(email, 'sample only')).toBe('verify');
  respond = () => reply(session);
  await auth.forgot(email);
  await auth.exchange('mock-recovery-code');
  await auth.cancelRecovery();
  await expect(auth.reset('sample only')).rejects.toBeDefined();
  await auth.forgot(email);
  respond = () => reply({ code: 'otp_expired' }, 400);
  await expect(auth.exchange('mock-expired-code')).rejects.toBeDefined();
  expect(await clients.readIdentity()).toBeNull();
});

test('offline null initial events keep the cached identity, explicit sign-out invalidates stale reads', async () => {
  let send!: (event: 'INITIAL_SESSION' | 'SIGNED_OUT') => void;
  jest.spyOn(clients.client.auth, 'onAuthStateChange').mockImplementation((listener) => {
    send = (event) => { void listener(event, null); };
    return { data: { subscription: { unsubscribe() {}, id: 'test', callback: listener } } };
  });
  mockStore.set(clients.storageKey, JSON.stringify({ ...session, expires_at: 1 }));
  const seen: (Identity | null)[] = [];
  const stop = watchIdentity(clients, (value) => seen.push(value));
  send('INITIAL_SESSION');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(seen).toEqual([identity]);
  send('INITIAL_SESSION');
  send('SIGNED_OUT');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(seen).toEqual([identity, null]);
  stop();
});

test('an expired session rejected by Supabase loses local access after the refresh decision', async () => {
  auth.dispose();
  mockStore.set(clients.storageKey, JSON.stringify({ ...session, expires_at: 1 }));
  respond = () => reply({ code: 'refresh_token_not_found' }, 400);
  await start();
  expect(requests).toContain('token');
  expect(await clients.readIdentity()).toBeNull();
});

test('an expired reset form cannot update credentials even if the SDK could refresh it', async () => {
  const clock = jest.spyOn(Date, 'now');
  await auth.forgot(email);
  expect(await auth.exchange('mock-recovery-code')).toBe('reset');
  clock.mockReturnValue((session.expires_at + 1) * 1000);
  await expect(auth.reset('sample only')).rejects.toMatchObject({ code: 'session_expired' });
  expect(requests).not.toContain('user');
});

test('confirmation disabled by the server still requires explicit sign-in to unlock a kitchen', async () => {
  expect(await auth.register(email, 'sample only')).toBe('confirmed');
  expect(await clients.readIdentity()).toBeNull();
});

const syncRequest = () => syncTransport(clients.client, identity, new AbortController().signal)(
  'kitchen_pull', { p_account: id, p_cursor: 0 },
);

test('the SDK sends the restored account session on the first RPC even during initialization', async () => {
  await auth.signIn(email, 'sample only');
  auth.dispose();
  const restored = await createAuthClients();
  if (!restored) throw new Error('Missing client');
  clients = restored;
  auth = authentication(clients);
  respond = (path, body, headers) => {
    if (path !== 'kitchen_pull' || body.p_account !== id ||
        headers.get('authorization') !== 'Bearer ' + session.access_token) return reply({}, 403);
    return reply({ owner: id, cursor: 1 });
  };
  await expect(syncRequest()).resolves.toEqual({ owner: id, cursor: 1 });
  expect(requests).toEqual(['token', 'kitchen_pull']);
});

test('a rejected JWT refreshes once and the retried RPC carries the renewed token', async () => {
  await auth.signIn(email, 'sample only');
  const renewed = { ...session, access_token: session.access_token + '2' };
  respond = (path, _, headers) => {
    if (path === 'token') return reply(renewed);
    if (headers.get('authorization') !== 'Bearer ' + renewed.access_token) return reply({ code: 'PGRST303' }, 401);
    return reply({ owner: id });
  };
  await expect(syncRequest()).resolves.toEqual({ owner: id });
  expect(requests).toEqual(['token', 'kitchen_pull', 'token', 'kitchen_pull']);
});

test('persistent JWT rejection stops after one refresh without an RPC retry loop', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await auth.signIn(email, 'sample only');
  respond = path => path === 'token' ? reply(session) : reply({ code: 'PGRST301' }, 401);
  await expect(syncRequest()).rejects.toBeInstanceOf(SessionChanged);
  expect(requests).toEqual(['token', 'kitchen_pull', 'token', 'kitchen_pull']);
});

test.each([401, 403])('SQLSTATE 42501 with HTTP %i is a permission failure and never triggers refresh', async status => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await auth.signIn(email, 'sample only');
  respond = () => reply({ code: '42501', message: 'untrusted message', details: email, hint: id }, status);
  await expect(syncRequest()).rejects.toBeInstanceOf(AccessDenied);
  expect(requests).toEqual(['token', 'kitchen_pull']);
  expect(await clients.readIdentity()).toEqual(identity);
  expect(warn.mock.calls).toEqual([['[Kitchen sync]', { stage: 'rpc', rpc: 'kitchen_pull', status, code: '42501' }]]);
});

test('missing session, wrong account and offline transport stay distinct', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(syncRequest()).rejects.toBeInstanceOf(SessionChanged);
  await auth.signIn(email, 'sample only');
  const other = syncTransport(clients.client, { ...identity, ownerId: 'different' }, new AbortController().signal);
  await expect(other('kitchen_pull', {})).rejects.toBeInstanceOf(SessionChanged);
  expect(requests).toEqual(['token']);
  respond = () => { throw new Error('offline'); };
  await expect(syncRequest()).rejects.toBeInstanceOf(Unavailable);
  expect(await clients.readIdentity()).toEqual(identity);
});

test('a stalled session lookup times out and its late result cannot send a request', async () => {
  await auth.signIn(email, 'sample only');
  const current = await clients.client.auth.getSession();
  let release!: (result: typeof current) => void;
  jest.spyOn(clients.client.auth, 'getSession').mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  jest.useFakeTimers();
  try {
    const result = expect(syncRequest()).rejects.toBeInstanceOf(Unavailable);
    jest.advanceTimersByTime(25_001);
    await result;
    release(current);
    await jest.advanceTimersByTimeAsync(0);
    expect(requests).toEqual(['token']);
  } finally {
    jest.useRealTimers();
  }
});

test('changing accounts immediately cancels a stalled lookup and prevents a late push', async () => {
  await auth.signIn(email, 'sample only');
  const controller = new AbortController();
  jest.spyOn(clients.client.auth, 'getSession').mockReturnValueOnce(new Promise(() => {}));
  const request = syncTransport(clients.client, identity, controller.signal)('kitchen_push', {});
  controller.abort();
  await expect(request).rejects.toBeInstanceOf(SessionChanged);
  expect(requests).toEqual(['token']);
});

test('an unresponsive HTTP request releases sync at the deadline and leaves the account ready to retry', async () => {
  await auth.signIn(email, 'sample only');
  const fetch = jest.mocked(globalThis.fetch);
  fetch.mockImplementationOnce(() => new Promise(() => {}));
  jest.useFakeTimers();
  try {
    const result = expect(syncRequest()).rejects.toBeInstanceOf(Unavailable);
    await jest.advanceTimersByTimeAsync(25_001);
    await result;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
  expect(await clients.readIdentity()).toEqual(identity);
  respond = () => reply({ owner: id, cursor: 1 });
  await expect(syncRequest()).resolves.toEqual({ owner: id, cursor: 1 });
});
