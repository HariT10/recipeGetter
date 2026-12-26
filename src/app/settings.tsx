import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { AccountForm } from '@/components/auth/AccountForm';
import { useAccount } from '@/components/auth/AccountProvider';
import { SyncCard } from '@/components/auth/SyncCard';
import { Action, ErrorText, Icon } from '@/components/Controls';
import { Page, page } from '@/components/Page';
import { authMessage, unavailable } from '@/domain/authentication';

export default function Settings() {
  const router = useRouter();
  const { identity, auth } = useAccount();
  const [form, setForm] = useState<'signIn' | 'register'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const signingOut = useRef(false);

  async function signOut() {
    if (!auth || signingOut.current) return;
    signingOut.current = true;
    setBusy(true);
    try {
      await auth.signOut();
    } catch (failure) {
      setError(authMessage(failure));
    } finally {
      signingOut.current = false;
      setBusy(false);
    }
  }

  if (!identity && form && auth) return <AccountForm initial={form} auth={auth} />;
  return (
    <Page title="Settings" fallback="/">
      <ScrollView contentContainerStyle={page.content}>
        <View style={page.card}>
          <View style={page.wrap}>
            <Icon name="account-circle-outline" size={32} />
            <Text style={page.title}>{identity ? 'Signed in' : 'Guest'}</Text>
          </View>
          {identity && <Text selectable style={page.label}>{identity.email}</Text>}
          <Text style={page.note}>{identity ? 'Your account kitchen syncs across devices. Photos stay on this device.'
            : 'Recipes and kitchen changes are saved only on this device.'}</Text>
        </View>
        {identity && <SyncCard />}
        <Text accessibilityRole="header" style={page.title}>Account management</Text>
        <View style={page.group}>
          {identity ? (
            <>
              <Text style={page.note}>Signing out keeps this kitchen on the device. Sign back in to reopen it.</Text>
              <ErrorText message={error} />
              <Action label={busy ? 'Signing out…' : 'Sign Out'} icon="logout" variant="soft" disabled={busy} onPress={signOut} />
            </>
          ) : (
            <>
              {!auth && <Text style={page.note}>{unavailable}</Text>}
              <Action label="Sign In" icon="login" disabled={!auth} onPress={() => setForm('signIn')} />
              <Action label="Create Account" variant="soft" disabled={!auth} onPress={() => setForm('register')} />
              <Action label="Continue as Guest" variant="text" onPress={() => router.dismissTo('/')} />
            </>
          )}
        </View>
      </ScrollView>
    </Page>
  );
}
