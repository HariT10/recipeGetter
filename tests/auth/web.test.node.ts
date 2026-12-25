import { expect, jest, test } from '@jest/globals';

import { takeCallback } from '@/auth/callback';
import { sessionStorage } from '@/auth/sessionStorage';

test('web removes the code before routing and persists the SDK session in origin storage', async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origin = 'https://app.example.org';
  const pathname = '/auth/callback';
  const replaceState = jest.fn();
  const values = new Map<string, string>();
  const browser = {
    location: { origin, pathname, href: origin + pathname + '?code=mock-recovery-code' },
    history: { replaceState, state: {} },
    localStorage: {
      setItem: (key: string, value: string) => values.set(key, value),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
    },
  };
  Object.defineProperty(globalThis, 'window', { value: browser, configurable: true });
  try {
    jest.requireActual('@/auth/webCallback');
    expect(replaceState).toHaveBeenCalledWith({}, '', expect.stringMatching(/^\/auth\/callback\?request=\d+$/));
    expect(takeCallback()).toBe('mock-recovery-code');
    await sessionStorage.setItem('session', 'test');
    expect(await sessionStorage.getItem('session')).toBe('test');
    await sessionStorage.removeItem('session');
    expect(values.size).toBe(0);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'window', prior);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
