import 'react-native-url-polyfill/auto';
import { fromByteArray } from 'base64-js';
import { digest, getRandomValues } from 'expo-crypto';

// Provide the Web Crypto operations used by Supabase PKCE on Hermes.
// Without subtle.digest the SDK would send a plain challenge.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
const nativeCrypto = globalThis.crypto;
if (!nativeCrypto.getRandomValues) Object.assign(nativeCrypto, { getRandomValues });
if (!nativeCrypto.subtle) Object.assign(nativeCrypto, { subtle: { digest } });

// Supabase encodes its binary challenge with btoa.
if (typeof globalThis.btoa !== 'function') {
  Object.assign(globalThis, {
    btoa: (value: string) => fromByteArray(Uint8Array.from(value, (char) => char.charCodeAt(0))),
  });
}
