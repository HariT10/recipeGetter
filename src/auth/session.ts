import type { Session } from '@supabase/supabase-js';
import { toByteArray } from 'base64-js';

import type { Account } from '@/database/syncProfile';

export type Identity = Account & { email: string };

// Consistency checks for the SDK's local cache, not proof of remote authorization.
// Offline access trusts the device. Only Supabase can issue or refresh a session.
export function cachedIdentity(raw: string | null, projectId: string): Identity | null {
  if (!raw) return null;
  try {
    const session: Session = JSON.parse(raw);
    const { user, access_token: token, refresh_token: refresh, expires_at: expiry } = session;
    if (typeof user.email_confirmed_at !== 'string' || !user.email_confirmed_at ||
        typeof user.email !== 'string' || !user.email || user.is_anonymous ||
        typeof user.id !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(user.id) ||
        typeof refresh !== 'string' || !refresh || !expiry || !Number.isSafeInteger(expiry) || expiry <= 0) return null;
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every((part) => /^[\w-]+$/.test(part))) return null;
    const payload = parts[1].padEnd(Math.ceil(parts[1].length / 4) * 4, '=');
    const claims = JSON.parse(new TextDecoder().decode(toByteArray(payload)));
    if (claims.sub !== user.id || claims.iss !== projectId + '/auth/v1' || claims.role !== 'authenticated') return null;
    return { projectId, ownerId: user.id, email: user.email };
  } catch {
    return null;
  }
}
