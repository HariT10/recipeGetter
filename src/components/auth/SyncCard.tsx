import { useState } from 'react';
import { Text, View } from 'react-native';

import { Action, Icon } from '@/components/Controls';
import { page } from '@/components/Page';
import type { Conflict } from '@/sync/conflicts';
import { useSync } from '@/sync/context';

const labels = {
  busy: 'Syncing…', ready: 'Up to date', offline: 'Can’t reach sync. Will retry automatically.',
  failed: 'Couldn’t update this kitchen. Changes are saved locally.',
  denied: 'The server denied sync access. Your changes are saved on this device.',
  session: 'Waiting for sign-in', review: 'Changes need review',
};

export function SyncCard() {
  const sync = useSync();
  const [decision, setDecision] = useState<Conflict>();
  const [drafts, showDrafts] = useState<string[]>();
  if (!sync) return null;
  const { phase, pending, last, conflict } = sync;
  const busy = phase === 'busy';
  return (
    <View style={page.card}>
      <View style={page.wrap}>
        <Icon name={phase === 'offline' ? 'cloud-off-outline' : 'cloud-sync-outline'} />
        <Text style={page.title}>Kitchen sync</Text>
      </View>
      <Text accessibilityLiveRegion="polite" style={page.label}>
        {phase === 'ready' && pending ? 'Waiting to sync' : labels[phase]}
      </Text>
      <Text style={page.note}>Last successful sync · {last ? new Date(last).toLocaleString() : 'Never'}</Text>
      {!!pending && <Text style={page.note}>{pending} pending {pending === 1 ? 'change' : 'changes'}</Text>}
      {conflict && !busy && (
        <View style={page.group}>
          <Text style={page.label}>Conflicting change · {conflict.command.replace('.', ' ')}</Text>
          <Text style={page.note}>This device · {conflict.mine}</Text>
          <Text style={page.note}>Cloud · {conflict.cloud}</Text>
          {conflict.balances.map((line, index) => <Text key={index} style={page.note}>{line}</Text>)}
          <Text style={page.note}>Sync is paused. Your local changes are still here.</Text>
          {conflict.canKeep && <Action label="Keep My Edit" onPress={() => sync.resolve(conflict, 'mine')} />}
          {decision === conflict ? (
            <>
              <Text style={page.note}>
                Restore the cloud version and move {conflict.count} pending {conflict.count === 1 ? 'change' : 'changes'} to
                local drafts? This includes dependent edits. Other changes will stay queued.
              </Text>
              <Action label="Restore Cloud Version" onPress={() => sync.resolve(conflict, 'cloud')} />
              <Action label="Cancel" variant="text" onPress={() => setDecision(undefined)} />
            </>
          ) : <Action label="Use Cloud Version" variant="soft" onPress={() => setDecision(conflict)} />}
        </View>
      )}
      <Action label="Sync Now" icon="sync" disabled={busy || !!conflict} onPress={sync.sync} />
      <Action label={drafts ? 'Hide Local Drafts' : 'View Local Drafts'} variant="text"
        onPress={() => drafts ? showDrafts(undefined) : void sync.drafts().then(showDrafts, () => showDrafts(['Unable to load drafts.']))} />
      {drafts?.length === 0 && <Text style={page.note}>No archived changes.</Text>}
      {drafts?.map((draft, index) => <Text key={index} selectable style={page.note}>{draft}</Text>)}
    </View>
  );
}
