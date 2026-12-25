export const callbackPath = '/auth/callback';

// Accept only one opaque PKCE code on the exact application endpoint. Ignore
// URL-provided flow types, destinations and tokens. Supabase verifies the code.
export function callbackCode(url: string, endpoint: string) {
  const prefix = endpoint + '?code=';
  if (!url.startsWith(prefix)) return null;
  const code = url.slice(prefix.length);
  return /^[A-Za-z0-9_-]{16,256}$/.test(code) ? code : null;
}

// Keep the single-use code out of navigation state, history and screen props.
let pending: string | null = null;
let sequence = 0;
export function captureCallback(url: string, endpoint: string) {
  pending = callbackCode(url, endpoint);
  return callbackPath + '?request=' + ++sequence;
}

export function takeCallback() {
  const code = pending;
  pending = null;
  return code;
}
