import './pkce';

import { createClient } from '@supabase/supabase-js';
import { uuid } from 'expo';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { createURL } from 'expo-linking';

import { authConfig } from './config';
import { cachedIdentity } from './session';
import { sessionStorage } from './sessionStorage';
import type { SessionStorage } from './storage';

export async function createAuthClients() {
  const config = authConfig(
    process.env.EXPO_PUBLIC_SUPABASE_URL,
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
  if (!config) return null;
  const { url, key } = config;
  const namespace = 'rg-' + await digestStringAsync(CryptoDigestAlgorithm.SHA256, url);
  const storageKey = namespace + '-auth';
  const readIdentity = async () => cachedIdentity(await sessionStorage.getItem(storageKey), url);
  const stored = await sessionStorage.getItem(storageKey);
  const initial = cachedIdentity(stored, url);
  if (stored !== null && !initial) await sessionStorage.removeItem(storageKey);

  const options = { detectSessionInUrl: false, persistSession: true, flowType: 'pkce' } as const;
  const client = createClient(url, key, {
    auth: { ...options, storageKey, storage: sessionStorage, autoRefreshToken: true },
  });

  // Email links get a separate in-memory session and broadcast channel. Persist
  // only the verifier for the latest request so cold starts and new tabs work.
  const linkKey = namespace + '-link-' + uuid.v4();
  const verifierKey = namespace + '-verifier';
  const memory = new Map<string, string>();
  const isVerifier = (name: string) => name === linkKey + '-code-verifier';
  const storage: SessionStorage = {
    getItem: async (name) => isVerifier(name) ? sessionStorage.getItem(verifierKey) : memory.get(name) ?? null,
    setItem: async (name, value) => {
      if (isVerifier(name)) await sessionStorage.setItem(verifierKey, value);
      else memory.set(name, value);
    },
    removeItem: async (name) => {
      if (isVerifier(name)) await sessionStorage.removeItem(verifierKey);
      else memory.delete(name);
    },
  };
  const links = createClient(url, key, {
    auth: { ...options, storageKey: linkKey, storage, autoRefreshToken: false },
  }).auth;

  const redirect = () => {
    if (!globalThis.crypto?.subtle?.digest || !globalThis.crypto.getRandomValues ||
        typeof TextEncoder === 'undefined') throw new Error('Secure links are unavailable.');
    return createURL('auth/callback');
  };

  return {
    client, links, initial, readIdentity, storageKey, redirect,
    clearLinks: async () => {
      memory.clear();
      await sessionStorage.removeItem(verifierKey);
    },
  };
}

export type AuthClients = NonNullable<Awaited<ReturnType<typeof createAuthClients>>>;
