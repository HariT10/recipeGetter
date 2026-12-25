import type { AuthClients } from './client';
import { takeCallback } from './callback';
import type { Identity } from './session';

export function authentication({ client: { auth }, links, redirect, readIdentity, clearLinks }: AuthClients) {
  let recoveryUntil = 0;
  let generation = 0;
  let exchanging = false;
  const linkEvents = links.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && exchanging && session?.expires_at) {
      recoveryUntil = session.expires_at * 1000;
    }
  });

  async function discardLinks() {
    generation++;
    recoveryUntil = 0;
    takeCallback();
    await clearLinks();
  }

  return {
    async signIn(email: string, password: string) {
      const { data, error } = await auth.signInWithPassword({ email, password });
      if (error?.code === 'email_not_confirmed') return 'verify';
      if (error) throw error;
      if (!data.user.email_confirmed_at || !(await readIdentity())) {
        await auth.signOut({ scope: 'local' });
        throw new Error('Invalid session.');
      }
      await discardLinks();
      return 'signedIn';
    },
    async register(email: string, password: string) {
      const { data, error } = await links.signUp({ email, password, options: { emailRedirectTo: redirect() } });
      if (error) throw error;
      if (!data.session) return 'verify';
      await discardLinks();
      return 'confirmed';
    },
    async resend(email: string) {
      const { error } = await links.resend({ type: 'signup', email, options: { emailRedirectTo: redirect() } });
      if (error) throw error;
    },
    async forgot(email: string) {
      const { error } = await links.resetPasswordForEmail(email, { redirectTo: redirect() });
      if (error) throw error;
    },
    async exchange(code: string) {
      if (exchanging) throw new Error('Link already in use.');
      const current = ++generation;
      recoveryUntil = 0;
      exchanging = true;
      try {
        const { data, error } = await links.exchangeCodeForSession(code);
        if (error) throw error;
        if (current !== generation || !data.session || !data.user.email_confirmed_at) throw new Error('Invalid link.');
        if (recoveryUntil > Date.now()) return 'reset';
        await discardLinks();
        return 'confirmed';
      } catch (error) {
        await discardLinks();
        throw error;
      } finally {
        exchanging = false;
      }
    },
    async reset(password: string) {
      if (recoveryUntil <= Date.now()) {
        await discardLinks();
        throw Object.assign(new Error('Invalid recovery.'), { code: 'session_expired' });
      }
      const { error } = await links.updateUser({ password });
      if (error) throw error;
      await discardLinks();
    },
    async cancelRecovery() {
      if (recoveryUntil || exchanging) await discardLinks();
    },
    async signOut() {
      // A failure deleting a verifier must not prevent local sign-out.
      await discardLinks().catch(() => undefined);
      // Local scope removes the SDK session even if remote revocation is offline.
      const { error } = await auth.signOut({ scope: 'local' });
      if (error && await readIdentity()) throw error;
    },
    dispose() {
      linkEvents.data.subscription.unsubscribe();
      void auth.dispose();
      void links.dispose();
    },
  };
}

export type Authentication = ReturnType<typeof authentication>;

// Read the same durable session the SDK uses, including on web broadcasts.
// INITIAL_SESSION can be null after a retryable offline refresh. Only an actual
// removal should lock a previously unlocked local kitchen.
export function watchIdentity(clients: AuthClients, changed: (identity: Identity | null) => void) {
  let revision = 0;
  function reload() {
    const current = ++revision;
    void clients.readIdentity().then((value) => {
      if (current === revision) changed(value);
    }).catch(() => {
      if (current === revision) changed(null);
    });
  }
  const { data } = clients.client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      revision++;
      changed(null);
    } else {
      reload();
    }
  });
  function storageChanged(event: StorageEvent) {
    if (!event.key || event.key === clients.storageKey) reload();
  }
  if (typeof window !== 'undefined') window.addEventListener?.('storage', storageChanged);
  return () => {
    revision++;
    data.subscription.unsubscribe();
    if (typeof window !== 'undefined') window.removeEventListener?.('storage', storageChanged);
  };
}
