import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync } from 'expo-crypto';

import { type Account, validateAccount } from './syncProfile';

export async function accountFile(account: Account, platform: 'native' | 'web') {
  validateAccount(account);
  const binding = JSON.stringify([account.projectId, account.ownerId]);
  if (platform === 'web') {
    // Expo SQLite's web VFS has a 64-byte path limit. Base64url keeps all
    // 256 bits and leaves room for both the "./" prefix and "-journal".
    const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, binding, { encoding: CryptoEncoding.BASE64 });
    const id = hash.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `rg-${id}.db`;
  }
  const id = await digestStringAsync(CryptoDigestAlgorithm.SHA256, binding);
  return `recipe-getter-${id}.db`;
}
