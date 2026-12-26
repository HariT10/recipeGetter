import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createURL } from 'expo-linking';
import { renderRouter } from 'expo-router/testing-library';

import { redirectSystemPath } from '@/app/+native-intent';
import type { Identity } from '@/auth/session';
import { databaseName, initializeDatabase } from '@/database/migrations';
import * as ranking from '@/domain/ml/ranking';
import { invalidLink, unavailable } from '@/domain/authentication';
import { recipes } from '@/repositories/recipes';

import { NodeDatabase } from '../database/nodeDatabase';

const mockDatabase = NodeDatabase;
const mockFiles = new Map<string, NodeDatabase>();
let mockIdentity: Identity | null;
let mockConfigured = true;
let mockNotify: (event: string) => void;
let mockEmailEvent: (event: string, session: { expires_at: number }) => void;
const mockSignIn = jest.fn(async ({ email }: { email: string }) => {
  mockIdentity = { email, ownerId: email.split('@')[0], projectId: 'test' };
  mockNotify('SIGNED_IN');
  return { data: { user: { email_confirmed_at: '2026-01-01' } }, error: null as null | { code: string; message: string } };
});
const mockSignUp = jest.fn(async () => ({ data: { session: null }, error: null }));
const mockResend = jest.fn(async () => ({ error: null }));
const mockForgot = jest.fn(async () => ({ error: null }));
const mockUpdate = jest.fn(async () => ({ error: null }));
const mockExchange = jest.fn(async () => {
  mockEmailEvent('PASSWORD_RECOVERY', { expires_at: Date.now() / 1000 + 3600 });
  return { data: { session: {}, user: { email_confirmed_at: '2026-01-01' } }, error: null };
});
const mockSubscription = { data: { subscription: { unsubscribe() {} } } };
let mockSyncDenied = false;
const mockPull = jest.fn(async (owner: string, cursor: number) => mockSyncDenied
  ? { status: 403, error: { code: '42501' }, data: null }
  : {
    status: 200,
    data: { owner, cursor: 1, changes: cursor ? [] : [
      { version: 1, kind: 'category', key: '00000000-0000-4000-8000-000000000001', value: { name: 'Base', isDefault: true } },
    ] },
    error: null,
  });
jest.mock('expo-linking', () => ({
  ...jest.requireActual<typeof import('expo-linking')>('expo-linking'),
  createURL: (path: string) => 'exp://localhost:8081/--/' + path,
}));
jest.mock('@/auth/client', () => ({
  createAuthClients: async () => !mockConfigured ? null : {
    initial: mockIdentity,
    readIdentity: async () => mockIdentity,
    clearLinks: async () => {},
    redirect: () => 'recipegetter://auth/callback',
    client: { rpc: (_name: string, args: { p_account: string; p_cursor: number }) => ({
      setHeader: () => ({ abortSignal: () => mockPull(args.p_account, args.p_cursor) }),
    }), auth: {
      getSession: async () => ({ data: { session: mockIdentity && { user: { id: mockIdentity.ownerId }, access_token: 'test' } } }),
      onAuthStateChange(listener: typeof mockNotify) { mockNotify = listener; return mockSubscription; },
      signInWithPassword: mockSignIn,
      signOut: async () => {
        mockIdentity = null;
        mockNotify('SIGNED_OUT');
        return { error: null };
      },
      async stopAutoRefresh() {},
      async startAutoRefresh() {},
      dispose() {},
    } },
    links: {
      onAuthStateChange(listener: typeof mockEmailEvent) { mockEmailEvent = listener; return mockSubscription; },
      signUp: mockSignUp, resend: mockResend, resetPasswordForEmail: mockForgot,
      exchangeCodeForSession: mockExchange, updateUser: mockUpdate,
      dispose() {},
    },
  },
}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, text: string) => JSON.parse(text)[1],
}));
jest.mock('expo-sqlite', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const context = React.createContext<NodeDatabase | null>(null);
  return {
    SQLiteProvider({ children, databaseName: name, onInit, onError }: React.PropsWithChildren<{
      databaseName: string; onInit: (db: NodeDatabase) => Promise<void>;
      onError: (error: Error) => void;
    }>) {
      const [ready, setReady] = React.useState(false);
      const [error, setError] = React.useState<Error>();
      React.useEffect(() => {
        if (!mockFiles.has(name)) mockFiles.set(name, Object.assign(new mockDatabase(), { databasePath: name }));
        void onInit(mockFiles.get(name)!).then(() => setReady(true), setError);
      }, [name, onInit]);
      if (error) onError(error);
      return ready ? <context.Provider value={mockFiles.get(name)!}>{children}</context.Provider> : null;
    },
    useSQLiteContext: () => React.useContext(context),
  };
});

const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => fireEvent.press(await button(name));
const enter = async (label: string, value: string) => fireEvent.changeText(await screen.findByLabelText(label), value);
const email = 'alice@example.org';
const credentials = async (address = email) => {
  await enter('Email', address);
  await enter('Password', 'sample only');
};
async function login(address: string) {
  await press('Settings');
  await press('Sign In');
  await credentials(address);
  await press('Sign In');
  await screen.findByText('What are we cooking today?');
}

beforeEach(() => {
  mockIdentity = null;
  mockSyncDenied = false;
  mockConfigured = true;
  jest.clearAllMocks();
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const db of mockFiles.values()) db.sqlite.close();
  mockFiles.clear();
});

test('guest, Alice and Bob reopen only their own SQLite data and rebuild Home state on switches', async () => {
  const ranker = jest.spyOn(ranking, 'createPreferenceRanker');
  const guest = new NodeDatabase();
  mockFiles.set(databaseName, guest);
  await initializeDatabase(guest);
  const save = (db: NodeDatabase, name: string) => recipes.create(db, {
    name, categoryId: 1, ingredients: [{ name: 'rice', quantity: 1, unit: 'cup' }],
  });
  await save(guest, 'Guest recipe');
  const router = await renderRouter('src/app');
  await fireEvent.press(await screen.findByRole('radio', { name: 'Quick Select' }));
  const oldFits = ranker.mock.calls.length;
  await login(email);
  expect(router.getPathname()).toBe('/');
  expect(ranker.mock.calls.length).toBeGreaterThan(oldFits);
  expect(screen.getByRole('radio', { name: 'My Kitchen', checked: true })).toBeTruthy();
  const alice = mockFiles.get('recipe-getter-alice.db')!;
  expect(await recipes.list(alice)).toEqual([]);
  await save(alice, 'Alice recipe');
  await press('Settings');
  await screen.findByText(email);
  await press('Sign Out');
  await login('bob@example.org');
  const bob = mockFiles.get('recipe-getter-bob.db')!;
  expect(await recipes.list(bob)).toEqual([]);
  await press('Settings');
  await press('Sign Out');
  await login(email);
  expect((await recipes.list(alice)).map((dish) => dish.name)).toEqual(['Alice recipe']);
  expect((await recipes.list(guest)).map((dish) => dish.name)).toEqual(['Guest recipe']);
  expect(await guest.getAllAsync('SELECT * FROM sync_outbox')).toEqual([]);
});

test('only the signed-in profile starts sync and exposes last success and manual refresh', async () => {
  await renderRouter('src/app');
  await screen.findByText('What are we cooking today?');
  expect(mockPull).not.toHaveBeenCalled();
  await login(email);
  await waitFor(() => expect(mockPull).toHaveBeenCalledWith('alice', 0));
  await press('Settings');
  await screen.findByText('Up to date');
  expect(screen.getByText(/Last successful sync/).props.children).not.toContain('Never');
  await press('Sync Now');
  await waitFor(() => expect(mockPull).toHaveBeenCalledWith('alice', 1));
  await press('Sign Out');
  await press('Settings');
  await screen.findByText('Guest');
  expect(screen.queryByText('Sync Now')).toBeNull();
});

test('a denied sync stays signed in and Sync Now succeeds after the database fix', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockIdentity = { ownerId: 'alice', projectId: 'test', email };
  mockSyncDenied = true;
  await renderRouter('src/app', { initialUrl: '/settings' });
  await screen.findByText(/server denied sync access/);
  expect(screen.getByText(email)).toBeTruthy();
  expect(screen.queryByText('Waiting for sign-in')).toBeNull();
  expect(screen.getByText(/Last successful sync.*Never/)).toBeTruthy();
  mockSyncDenied = false;
  await press('Sync Now');
  await screen.findByText('Up to date');
  expect(screen.getByText(email)).toBeTruthy();
  expect(mockSignIn).not.toHaveBeenCalled();
});

test('a mismatched account binding closes the failed handle and reports only safe diagnostics', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const closeAsync = jest.fn(async () => {});
  const wrongFile = Object.assign(new NodeDatabase(), { databasePath: 'recipe-getter-alice.db', closeAsync });
  await initializeDatabase(wrongFile);
  mockFiles.set(wrongFile.databasePath, wrongFile);
  mockIdentity = { ownerId: 'alice', projectId: 'test', email };
  await renderRouter('src/app');
  await screen.findByText(/Couldn’t open this kitchen/);
  expect(closeAsync).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith('[Kitchen] Database error', {
    platform: expect.any(String), profile: 'account', stage: 'initialize',
    filenameLength: wrongFile.databasePath.length, reason: 'profile mismatch',
  });
  expect(screen.queryByText('What are we cooking today?')).toBeNull();
  expect(await wrongFile.getFirstAsync('SELECT mode FROM sync_profile')).toEqual({ mode: 'guest' });
});

test('registration validates, masks secrets, offers resend and handles unconfirmed sign-in', async () => {
  await renderRouter('src/app', { initialUrl: '/settings' });
  await screen.findByText('Guest');
  await press('Create Account');
  await enter('Email', email);
  await enter('Password', 'short');
  await press('Create Account');
  await screen.findByText('Use at least 8 characters for your password.');
  expect(mockSignUp).not.toHaveBeenCalled();
  await press('Show password');
  expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
  await press('Hide password');
  await enter('Password', 'sample only');
  await press('Create Account');
  expect(mockSignUp).toHaveBeenCalledTimes(1);
  await press('Resend Verification Email');
  expect(mockResend).toHaveBeenCalledTimes(1);
  await press('Sign In');
  mockSignIn.mockResolvedValueOnce({ data: { user: { email_confirmed_at: '' } }, error: { code: 'email_not_confirmed', message: 'internal' } });
  await enter('Password', 'sample only');
  await press('Sign In');
  await screen.findByText('Verify Your Email');
  expect(screen.queryByText('internal')).toBeNull();
  await press('Continue as Guest');
  await screen.findByText('What are we cooking today?');
});

test('invalid sign-in shows a safe error and blocks duplicate requests, then allows forgot password', async () => {
  await renderRouter('src/app', { initialUrl: '/settings' });
  await press('Sign In');
  await credentials();
  let finish!: () => void;
  mockSignIn.mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ data: { user: { email_confirmed_at: '' } }, error: { code: 'invalid_credentials', message: 'internal' } });
  }));
  await press('Sign In');
  expect((await button('Sign In')).props.accessibilityState.disabled).toBe(true);
  await press('Sign In');
  expect(mockSignIn).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await screen.findByText('The email or password is incorrect.');
  expect(screen.queryByText('internal')).toBeNull();
  await press('Forgot Password');
  await press('Send Reset Link');
  expect(mockForgot).toHaveBeenCalledTimes(1);
  await screen.findByText(/If an account exists/);
});

test('a valid recovery link opens reset only, validates confirmation and returns to sign-in', async () => {
  // renderRouter takes a pathname. Pass the full URL through the native hook first.
  const initialUrl = redirectSystemPath({ path: createURL('auth/callback') + '?code=mock-recovery-code' });
  const router = await renderRouter({ appDir: 'src/app', overrides: { '+native-intent': {} } }, { initialUrl });
  expect(router.getSearchParams()).toHaveProperty('request');
  expect(mockExchange).toHaveBeenCalledTimes(1);
  await enter('New password', 'new sample');
  await enter('Confirm password', 'mismatch');
  await press('Save New Password');
  expect(mockUpdate).not.toHaveBeenCalled();
  await enter('Confirm password', 'new sample');
  await press('Save New Password');
  await screen.findByText(/Password saved/);
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockIdentity).toBeNull();
});

test('a direct visit or invalid callback cannot open password reset', async () => {
  await renderRouter('src/app', { initialUrl: '/auth/callback?type=recovery' });
  await screen.findByText(invalidLink);
  expect(mockExchange).not.toHaveBeenCalled();
});

test('missing configuration does not block guest navigation or access to Settings', async () => {
  mockConfigured = false;
  const router = await renderRouter('src/app');
  await press('Settings');
  await screen.findByText(unavailable);
  expect((await button('Sign In')).props.accessibilityState.disabled).toBe(true);
  await press('Continue as Guest');
  await waitFor(() => expect(router.getPathname()).toBe('/'));
});

test('startup restores an offline account directly and a later revocation returns to the guest kitchen', async () => {
  mockIdentity = { ownerId: 'alice', projectId: 'test', email };
  const router = await renderRouter('src/app', { initialUrl: '/settings' });
  await screen.findByText(email);
  expect(mockFiles.has(databaseName)).toBe(false);
  expect(mockSignIn).not.toHaveBeenCalled();
  await act(async () => mockNotify('INITIAL_SESSION'));
  await screen.findByText(email);
  await act(async () => {
    mockIdentity = null;
    mockNotify('SIGNED_OUT');
  });
  await screen.findByText('What are we cooking today?');
  expect(router.getPathname()).toBe('/');
  await press('Settings');
  await screen.findByText('Guest');
  expect(screen.queryByText(email)).toBeNull();
});
