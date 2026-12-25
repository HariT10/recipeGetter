export type AuthForm = 'signIn' | 'register' | 'forgot' | 'verify' | 'reset';

export function validateCredentials(form: AuthForm, email: string, password: string, repeat: string) {
  if (form !== 'reset' && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return 'Enter a valid email address.';
  }
  if (form === 'forgot' || form === 'verify') return;
  if (!password) return 'Enter your password.';
  if (form === 'signIn') return;
  if (Array.from(password).length < 8 || !password.trim()) {
    return 'Use at least 8 characters for your password.';
  }
  if (form === 'reset' && password !== repeat) return 'The passwords don’t match.';
}

export const unavailable = 'Account access is unavailable on this device. You can still cook as a guest.';
export const invalidLink = 'This link is invalid or expired. Request a new email and open the latest link on the same device and browser.';

export function authMessage(error: unknown) {
  const { code, status } = (error ?? {}) as { code?: string; status?: number };
  if (status === 0 || (status && status >= 500)) return 'Can’t connect right now. Check your connection and try again.';
  if (status === 429) return 'Too many requests. Wait a little before trying again.';
  switch (code) {
    case 'invalid_credentials': return 'The email or password is incorrect.';
    case 'weak_password': return 'Choose a stronger password with more characters, numbers and symbols.';
    case 'same_password': return 'Choose a different password.';
    case 'otp_expired':
    case 'session_expired':
    case 'session_not_found': return invalidLink;
    default: return 'Couldn’t complete that request. Please try again.';
  }
}
