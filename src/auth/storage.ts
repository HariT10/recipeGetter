export interface SessionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

// A session can exceed the size of a single Keychain item. Publish a new
// generation only after every chunk is durable. Readers never mix generations.
export function chunkedStorage(store: SessionStorage, newId: () => string): SessionStorage {
  function parts(key: string, manifest: string | null) {
    const match = /^([a-z0-9-]+)\.(\d{1,3})$/i.exec(manifest ?? '');
    if (!match) return [];
    return Array.from({ length: Number(match[2]) }, (_, i) => `${key}.${match[1]}.${i}`);
  }

  async function discard(keys: string[]) {
    await Promise.all(keys.map((key) => store.removeItem(key).catch(() => undefined)));
  }

  // SecureStore operations can overlap during refresh, logout and restoration.
  let pending = Promise.resolve();
  function serial<T>(action: () => Promise<T>) {
    const result = pending.then(action);
    pending = result.then(() => undefined, () => undefined);
    return result;
  }

  return {
    getItem: (key) => serial(async () => {
      const keys = parts(key, await store.getItem(key));
      if (!keys.length) return null;
      const values = await Promise.all(keys.map((part) => store.getItem(part)));
      if (values.includes(null)) return null;
      // A truncated escape cannot be a valid session. Keep actual device
      // read errors separate so temporary storage failures remain retryable.
      try {
        return decodeURIComponent(values.join(''));
      } catch {
        return null;
      }
    }),
    setItem: (key, value) => serial(async () => {
      const previous = parts(key, await store.getItem(key));
      const chunks = encodeURIComponent(value).match(/.{1,1800}/g) ?? [''];
      if (chunks.length > 999) throw new Error('Session too large.');
      const manifest = `${newId()}.${chunks.length}`;
      const keys = parts(key, manifest);
      try {
        for (const [i, chunk] of chunks.entries()) await store.setItem(keys[i], chunk);
        await store.setItem(key, manifest);
      } catch (error) {
        await discard(keys);
        throw error;
      }
      await discard(previous);
    }),
    removeItem: (key) => serial(async () => {
      const keys = parts(key, await store.getItem(key));
      await store.removeItem(key);
      await discard(keys);
    }),
  };
}
