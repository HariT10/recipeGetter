import type { SessionStorage } from './storage';

// Only used by web. Metro selects SecureStore on iOS and Android.
export const sessionStorage: SessionStorage = {
  getItem: async (key) => window.localStorage.getItem(key),
  setItem: async (key, value) => window.localStorage.setItem(key, value),
  removeItem: async (key) => window.localStorage.removeItem(key),
};
