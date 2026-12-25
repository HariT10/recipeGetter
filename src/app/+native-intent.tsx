import { createURL } from 'expo-linking';

import { callbackPath, captureCallback } from '@/auth/callback';

export function redirectSystemPath({ path }: { path: string }) {
  if (!path.includes('auth/callback')) return path;
  try {
    return captureCallback(path, createURL('auth/callback'));
  } catch {
    return callbackPath;
  }
}
