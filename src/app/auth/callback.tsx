import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { takeCallback } from '@/auth/callback';
import { AccountForm } from '@/components/auth/AccountForm';
import { useAccount } from '@/components/auth/AccountProvider';
import { Action, ErrorText } from '@/components/Controls';
import { Page, page } from '@/components/Page';
import { invalidLink, unavailable } from '@/domain/authentication';
import { colors } from '@/theme/tokens';

export default function Callback() {
  const { request } = useLocalSearchParams<{ request?: string }>();
  return <EmailLink key={request} />;
}

function EmailLink() {
  const router = useRouter();
  const { auth, identity } = useAccount();
  const [result, setResult] = useState<'confirmed' | 'reset' | 'invalid'>();
  const exchange = useRef<Promise<string> | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    if (!exchange.current) {
      const code = takeCallback();
      exchange.current = auth && code && !identity ? auth.exchange(code) : Promise.resolve('invalid');
    }
    void exchange.current.then((outcome) => {
      if (mounted.current) setResult(outcome === 'reset' || outcome === 'confirmed' ? outcome : 'invalid');
    }).catch(() => { if (mounted.current) setResult('invalid'); });
    return () => {
      mounted.current = false;
      // Strict Mode briefly reconnects effects on the same screen.
      queueMicrotask(() => {
        if (!mounted.current) void auth?.cancelRecovery().catch(() => undefined);
      });
    };
  }, [auth, identity]);

  if (!result) return <View style={page.center}><ActivityIndicator color={colors.primary} accessibilityLabel="Checking link" /></View>;
  if (auth && result !== 'invalid') return (
    <AccountForm auth={auth} initial={result === 'reset' ? 'reset' : 'signIn'}
      notice={result === 'confirmed' ? 'Email verified. Sign in to open your kitchen.' : undefined} />
  );
  return (
    <Page title="Account link" fallback="/">
      <View style={page.content}>
        <ErrorText message={!auth ? unavailable : identity ? 'Sign out before opening an account link.' : invalidLink} />
        <Action label="Account Settings" onPress={() => router.replace('/settings')} />
        <Action label="Back to Home" variant="text" onPress={() => router.dismissTo('/')} />
      </View>
    </Page>
  );
}
