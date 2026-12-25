import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

// Refresh when returning from a child screen and ignore late reads after leaving.
export function useFocusedData<T>(load: () => Promise<T>, { discardStale = false } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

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
    retry();
    return () => {
      request.current++;
      if (discardStale) setData(null);
    };
  }, [retry, discardStale]));

  return { data, failed, retry };
}
