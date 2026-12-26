import { createContext, useContext } from 'react';

import type { Conflict } from './conflicts';
import type { SyncStatus } from './worker';

export interface KitchenSync extends SyncStatus {
  phase: 'busy' | 'ready' | 'offline' | 'session' | 'denied' | 'review' | 'failed';
  sync: () => void;
  resolve: (conflict: Conflict, choice: 'mine' | 'cloud') => void;
  drafts: () => Promise<string[]>;
}

export const SyncContext = createContext<KitchenSync | null>(null);
export const useSync = () => useContext(SyncContext);
export const RemoteRevision = createContext(0);
