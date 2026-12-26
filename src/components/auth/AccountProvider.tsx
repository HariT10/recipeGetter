import { useNavigationContainerRef, useRouter } from 'expo-router';
import { type SQLiteDatabase, SQLiteProvider } from 'expo-sqlite';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';

import { type AuthClients, createAuthClients } from '@/auth/client';
import { type Authentication, authentication, watchIdentity } from '@/auth/service';
import type { Identity } from '@/auth/session';
import { Action, ErrorText } from '@/components/Controls';
import { Kitchen } from '@/components/Demo';
import { page } from '@/components/Page';
import { accountFile } from '@/database/accountFile';
import { databaseName, initializeAccountDatabase, initializeDatabase } from '@/database/migrations';
import { colors } from '@/theme/tokens';

import { SyncProvider } from './SyncProvider';

interface AccountState {
  auth: Authentication | null;
  identity: Identity | null;
}
type Client = AuthClients['client'];
const AccountContext = createContext<AccountState>({ auth: null, identity: null });
export const useAccount = () => useContext(AccountContext);

function LoadingKitchen() {
  return <View style={page.center}><ActivityIndicator accessibilityLabel="Opening kitchen" color={colors.primary} /></View>;
}

// Never log filenames, session details, SQL or raw driver errors.
function logKitchenFailure(stage: 'filename' | 'open' | 'initialize' | 'close', file: string | null, error: unknown) {
  if (!__DEV__) return;
  const message = error instanceof Error ? error.message : '';
  const reason = /locked|busy|access.?handle/i.test(message) ? 'locked'
    : /different profile|cannot be rebound/i.test(message) ? 'profile mismatch'
    : /sqlite3_open_v2/i.test(message) ? 'sqlite3_open_v2' : 'unknown';
  console.warn('[Kitchen] Database error', {
    platform: Platform.OS, profile: file === databaseName ? 'guest' : 'account',
    stage, filenameLength: file?.length, reason,
  });
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const [account, setAccount] = useState<AccountState & { client?: Client }>();

  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;

    async function start() {
      const clients = await createAuthClients();
      if (!clients) {
        if (active) setAccount({ auth: null, identity: null });
        return;
      }
      const auth = authentication(clients);
      if (!active) return auth.dispose();
      let owner = clients.initial?.ownerId;
      setAccount({ auth, identity: clients.initial, client: clients.client });
      const unsubscribe = watchIdentity(clients, (identity) => {
        if (!active) return;
        setAccount({ auth, identity, client: clients.client });
        if (owner !== identity?.ownerId) {
          owner = identity?.ownerId;
          // A rejected refresh can arrive before SQLite has mounted the stack.
          if (navigation.isReady()) router.dismissTo('/');
        }
      });

      // The SDK manages browser visibility. Native refresh belongs to the foreground.
      const refresh = (state: string) => {
        const main = clients.client.auth;
        void (state === 'active' ? main.startAutoRefresh() : main.stopAutoRefresh()).catch(() => undefined);
      };
      const listener = Platform.OS === 'web' ? null : AppState.addEventListener('change', refresh);
      if (listener && AppState.currentState && AppState.currentState !== 'active') refresh(AppState.currentState);

      stop = () => {
        listener?.remove();
        unsubscribe();
        auth.dispose();
      };
    }

    void start().catch(() => {
      if (active) setAccount({ auth: null, identity: null });
    });
    return () => { active = false; stop?.(); };
  }, [navigation, router]);

  if (!account) return <LoadingKitchen />;
  const { identity } = account;
  const profileKey = identity ? JSON.stringify([identity.projectId, identity.ownerId]) : 'guest';
  return (
    <AccountContext.Provider value={{ identity, auth: account.auth }}>
      {/* Replace every consumer, including demo state, drafts and Home's ML ranker. */}
      <ProfileKitchen key={profileKey} client={account.client}>{children}</ProfileKitchen>
    </AccountContext.Provider>
  );
}

function ProfileKitchen({ children, client }: { children: ReactNode; client?: Client }) {
  const { identity, auth } = useAccount();
  const [file, setFile] = useState(identity ? null : databaseName);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ownerId = identity?.ownerId;
  const projectId = identity?.projectId;
  const binding = useMemo(() => ownerId && projectId ? { ownerId, projectId } : null, [ownerId, projectId]);
  const stage = useRef<'open' | 'initialize'>('open');
  const initialize = useCallback(async (db: SQLiteDatabase) => {
    stage.current = 'initialize';
    try {
      if (binding) await initializeAccountDatabase(db, binding);
      else await initializeDatabase(db);
    } catch (error) {
      // SQLiteProvider only takes ownership after onInit resolves.
      await db.closeAsync().catch((failure) => logKitchenFailure('close', file, failure));
      throw error;
    }
  }, [binding, file]);

  useEffect(() => {
    if (!binding) return;
    let active = true;
    void accountFile(binding, Platform.OS === 'web' ? 'web' : 'native').then((name) => {
      if (active) setFile(name);
    }).catch((error) => {
      if (!active) return;
      logKitchenFailure('filename', null, error);
      setFailed(true);
    });
    return () => { active = false; };
  }, [binding, attempt]);

  if (failed) return (
    <View style={page.center}>
      <ErrorText message="Couldn’t open this kitchen. Your saved data hasn’t been replaced." />
      <Action label="Try Again" onPress={() => {
        stage.current = 'open';
        setFailed(false);
        setAttempt(attempt + 1);
      }} />
      {identity && auth && <Action label="Sign Out" variant="text" onPress={() => void auth.signOut().catch(() => setFailed(true))} />}
    </View>
  );
  if (!file) return <LoadingKitchen />;
  return (
    <SQLiteProvider databaseName={file} onInit={initialize} onError={(error) => queueMicrotask(() => {
      logKitchenFailure(stage.current, file, error);
      setFailed(true);
    })}>
      {binding && client ? (
        <SyncProvider account={binding} client={client}>
          <Kitchen>{children}</Kitchen>
        </SyncProvider>
      ) : <Kitchen>{children}</Kitchen>}
    </SQLiteProvider>
  );
}
