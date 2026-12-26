import { useFocusEffect } from 'expo-router';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { RemoteRevision } from '@/sync/context';

// Refresh when returning from a child screen and ignore late reads after leaving.
export function useFocusedData<T>(load: () => Promise<T>, { discardStale = false } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const revision = useContext(RemoteRevision);
  const lastRevision = useRef(revision);
  const focused = useRef(false);

  const retry = useCallback(() => {
    const current = ++request.current;
    setFailed(false);
    return load().then(
      (value) => { if (current === request.current) setData(value); },
      () => {
        if (current !== request.current) return;
        if (discardStale) setData(null);
        setFailed(true);
      },
    );
  }, [load, discardStale]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    retry();
    return () => {
      focused.current = false;
      request.current++;
      if (discardStale) setData(null);
    };
  }, [retry, discardStale]));

  useEffect(() => {
    if (focused.current && lastRevision.current !== revision) void retry();
    lastRevision.current = revision;
  }, [retry, revision]);

  return { data, failed, retry };
}
