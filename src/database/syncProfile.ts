import { type Database, transaction } from './connection';

export interface Account {
  projectId: string;
  ownerId: string;
}

export type Profile = { mode: 'guest' | 'demo' } | ({ mode: 'account' } & Account);

export function validateAccount({ projectId, ownerId }: Account) {
  for (const id of [projectId, ownerId]) {
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || id.includes('\0')) {
      throw new Error('Invalid account binding.');
    }
  }
}

// Each database contains exactly one immutable binding. Check it again inside
// every future worker transaction, including responses arriving after a switch.
export async function requireProfile(db: Database, profile: Profile) {
  const account = profile.mode === 'account' ? profile : null;
  if (account) validateAccount(account);
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM sync_profile WHERE mode = ? AND project_id IS ? AND owner_id IS ?`,
    profile.mode, account?.projectId ?? null, account?.ownerId ?? null,
  );
  if (!row) throw new Error('This database belongs to a different profile.');
  return row.id;
}

// Worker-only boundary. Incoming state and its metadata use direct SQL here.
// Calling a local repository inside the transaction would queue a second write.
export function accountTransaction<T>(db: Database, account: Account, work: (profileId: string) => Promise<T>) {
  const binding = { ...account, mode: 'account' } as const;
  return transaction(db, async () => work(await requireProfile(db, binding)));
}
