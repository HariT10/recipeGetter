import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Authentication } from '@/auth/service';
import { Action, ErrorText, Field, Icon, SuccessText } from '@/components/Controls';
import { Page, page } from '@/components/Page';
import { type AuthForm, authMessage, validateCredentials } from '@/domain/authentication';
import { colors, spacing } from '@/theme/tokens';

const actions = {
  signIn: 'Sign In', register: 'Create Account', forgot: 'Send Reset Link',
  verify: 'Resend Verification Email', reset: 'Save New Password',
};
const headings = { ...actions, forgot: 'Forgot Password', verify: 'Verify Your Email', reset: 'Reset Password' };

function PasswordField({ label, value, change, creating, disabled }: {
  label: string;
  value: string;
  change: (text: string) => void;
  creating: boolean;
  disabled: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <View style={page.group}>
      <Text style={page.label}>{label}</Text>
      <Field label={label} value={value} onChangeText={change} editable={!disabled}
        secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false}
        autoComplete={creating ? 'new-password' : 'current-password'}
        trailing={<Action icon={visible ? 'eye-off-outline' : 'eye-outline'} variant="text" iconOnly
          label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onPress={() => setVisible(!visible)} />} />
    </View>
  );
}

export function AccountForm({ auth, initial, notice }: {
  auth: Authentication;
  initial: AuthForm;
  notice?: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState(notice);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const reset = form === 'reset';
  const verifying = form === 'verify';

  function show(next: AuthForm, success?: string) {
    setForm(next);
    setPassword('');
    setRepeat('');
    setMessage(success);
    setError(undefined);
  }

  async function submit() {
    if (submitting.current) return;
    Keyboard.dismiss();
    const address = email.trim();
    const invalid = validateCredentials(form, address, password, repeat);
    setError(invalid);
    setMessage(undefined);
    if (invalid) return;
    submitting.current = true;
    setBusy(true);
    try {
      switch (form) {
        case 'signIn':
          if (await auth.signIn(address, password) === 'verify') show('verify');
          break;
        case 'register':
          if (await auth.register(address, password) === 'verify') show('verify');
          else show('signIn', 'Account created. Sign in to open your kitchen.');
          break;
        case 'verify':
          await auth.resend(address);
          setMessage('If verification is needed, check your inbox for a new link.');
          break;
        case 'forgot':
          await auth.forgot(address);
          show('signIn', 'If an account exists, check your email for a reset link. Open it on this device and browser.');
          break;
        case 'reset':
          await auth.reset(password);
          show('signIn', 'Password saved. Sign in with your new password.');
      }
    } catch (failure) {
      setError(authMessage(failure));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Page title={headings[form]} fallback="/">
      <ScrollView contentContainerStyle={page.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <Icon name="pot-steam-outline" size={34} />
          <Text style={[page.title, styles.title]}>RecipeGetter</Text>
        </View>
        <View style={styles.form}>
          <Text style={page.note}>
            {verifying ? 'Check your inbox. Open the latest link on this device and browser, then sign in.'
              : form === 'forgot' ? 'Enter your email to request a password reset link.'
              : reset ? 'Choose a new password for your account.'
              : 'Your account has a separate kitchen on this device. Guest recipes stay where they are.'}
          </Text>
          <SuccessText message={message} />
          {!reset && (
            <View style={page.group}>
              <Text style={page.label}>Email</Text>
              <Field label="Email" leading="email-outline" autoComplete="email" autoCapitalize="none"
                keyboardType="email-address" autoCorrect={false} placeholder="you@example.com"
                editable={!busy} value={email} onChangeText={setEmail} />
            </View>
          )}
          {form !== 'forgot' && !verifying && (
            <View style={page.group} key={form}>
              <PasswordField label={reset ? 'New password' : 'Password'} value={password} change={setPassword}
                disabled={busy} creating={form !== 'signIn'} />
              {form !== 'signIn' && <Text style={page.note}>Use at least 8 characters.</Text>}
              {reset && <PasswordField label="Confirm password" value={repeat} change={setRepeat} disabled={busy} creating />}
            </View>
          )}
          <ErrorText message={error} />
          {busy && <ActivityIndicator color={colors.primary} accessibilityLabel="Please wait" />}
          <Action label={actions[form]} onPress={() => void submit()} disabled={busy} />
          {form === 'signIn' && (
            <>
              <Action label="Forgot Password" variant="text" onPress={() => show('forgot')} disabled={busy} />
              <Action label="Create Account" variant="soft" onPress={() => show('register')} disabled={busy} />
            </>
          )}
          {!reset && form !== 'signIn' &&
            <Action label="Sign In" variant="soft" onPress={() => show('signIn')} disabled={busy} />}
        </View>
        <Action label="Continue as Guest" variant="text" icon="account-outline"
          onPress={() => router.dismissTo('/')} disabled={busy} />
      </ScrollView>
    </Page>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', gap: spacing.small, paddingVertical: spacing.medium },
  title: { color: colors.primary },
  form: { ...page.card, padding: spacing.medium, gap: spacing.medium },
});
