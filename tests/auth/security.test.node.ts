import { expect, test } from '@jest/globals';

import { callbackCode, captureCallback, takeCallback } from '@/auth/callback';
import { authConfig } from '@/auth/config';
import { cachedIdentity } from '@/auth/session';
import { chunkedStorage } from '@/auth/storage';
import { authMessage, validateCredentials } from '@/domain/authentication';

const project = 'https://test.example.org';
const email = 'cook@example.org';
const owner = '12345678-1234-4000-8000-123456789012';

test('configuration fails closed without a publishable key and an HTTPS project origin', () => {
  const key = 'sb_publishable_example';
  expect(authConfig()).toBeNull();
  expect(authConfig(project)).toBeNull();
  expect(authConfig(undefined, key)).toBeNull();
  for (const url of ['http://test.example.org', 'invalid', project + '/path', project + '?next=test']) {
    expect(authConfig(url, key)).toBeNull();
  }
  for (const invalid of ['sb_secret_example', 'header.payload.signature', 'sb_publishable_', '']) {
    expect(authConfig(project, invalid)).toBeNull();
  }
  expect(authConfig(project + '/', key)).toEqual({ url: project, key });
});

test('validates email, new password length, whitespace and matching without changing sign-in passwords', () => {
  expect(validateCredentials('forgot', 'foo@', '', '')).toBeDefined();
  expect(validateCredentials('forgot', email, '', '')).toBeUndefined();
  expect(validateCredentials('register', email, '1234567', '')).toBeDefined();
  expect(validateCredentials('register', email, '        ', '')).toBeDefined();
  expect(validateCredentials('register', email, '12345678', '')).toBeUndefined();
  expect(validateCredentials('reset', '', '12345678', '12345679')).toBeDefined();
  expect(validateCredentials('reset', '', '12345678', '12345678')).toBeUndefined();
  expect(validateCredentials('signIn', email, '', '')).toBeDefined();
  expect(validateCredentials('signIn', email, 'short', '')).toBeUndefined();
  expect(authMessage({ message: 'internal details', code: 'unknown' })).not.toContain('internal');
  expect(authMessage({ status: 429 })).toMatch(/Wait/);
});

test.each(['recipegetter://auth/callback', 'https://app.example.org/auth/callback', 'exp://localhost:8081/--/auth/callback'])(
  'allows a single PKCE code on exactly %s and strips it before routing', (endpoint) => {
    const code = '0123456789-abcdef';
    const url = endpoint + '?code=' + code;
    for (const invalid of [url + '&code=other', url + '#access_token=x', url + '&type=recovery',
      'https://attacker.example/' + url, endpoint + '/?code=' + code, endpoint + '?code=', endpoint + '#error=invalid']) {
      expect(callbackCode(invalid, endpoint)).toBeNull();
    }
    expect(captureCallback(url, endpoint)).not.toContain(code);
    expect(takeCallback()).toBe(code);
    expect(takeCallback()).toBeNull();
  },
);

test('offline identity requires a matching issuer, subject, confirmed user and structurally intact SDK session', () => {
  const payload = Buffer.from(JSON.stringify({ sub: owner, iss: project + '/auth/v1', role: 'authenticated' })).toString('base64url');
  const user = { email, id: owner, email_confirmed_at: '2026-01-01' };
  const session = { user, access_token: 'mock.' + payload + '.mock', refresh_token: 'mock', expires_at: 1 };
  const read = (overrides: object) => cachedIdentity(JSON.stringify({ ...session, ...overrides }), project);
  expect(read({})).toEqual({ ownerId: owner, email, projectId: project });
  expect(read({ user: { ...user, id: owner.replace('1', '2') } })).toBeNull();
  expect(read({ user: { ...user, email_confirmed_at: null } })).toBeNull();
  expect(read({ refresh_token: null })).toBeNull();
  expect(read({ access_token: 'broken' })).toBeNull();
  expect(cachedIdentity(JSON.stringify(session), project + '.other')).toBeNull();
  expect(cachedIdentity('{', project)).toBeNull();
});

test('protected storage rotates large Unicode sessions atomically and removes all reachable parts', async () => {
  const items = new Map<string, string>();
  let id = 0;
  let fail = false;
  const storage = chunkedStorage({
    getItem: async (name) => items.get(name) ?? null,
    setItem: async (name, value) => {
      if (fail && name.endsWith('.1')) throw new Error('interrupted');
      items.set(name, value);
    },
    removeItem: async (name) => { items.delete(name); },
  }, () => String(++id));
  const long = '🍲'.repeat(900);
  await storage.setItem('session', long);
  expect([...items.values()].every((part) => Buffer.byteLength(part) < 2048)).toBe(true);
  const before = new Map(items);
  fail = true;
  await expect(storage.setItem('session', long + 'more')).rejects.toThrow('interrupted');
  expect(items).toEqual(before);
  expect(await storage.getItem('session')).toBe(long);
  fail = false;
  await storage.setItem('session', 'other');
  expect(items.size).toBe(2);
  expect(await storage.getItem('session')).toBe('other');
  await storage.removeItem('session');
  expect(await storage.getItem('session')).toBeNull();
  expect(items.size).toBe(0);
});

test('malformed protected session chunks fail closed and storage remains usable', async () => {
  const items = new Map([['session', 'old.1'], ['session.old.0', '%E0%A4']]);
  const storage = chunkedStorage({
    getItem: async key => items.get(key) ?? null,
    setItem: async (key, value) => { items.set(key, value); },
    removeItem: async key => { items.delete(key); },
  }, () => 'new');
  expect(await storage.getItem('session')).toBeNull();
  await storage.setItem('session', 'replacement');
  expect(await storage.getItem('session')).toBe('replacement');
});
