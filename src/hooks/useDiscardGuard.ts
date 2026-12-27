import { usePreventRemove } from 'expo-router';
import { useState } from 'react';

import { showAlert } from '@/utils/dialogs';

export function useDiscardGuard(dirty: boolean, saving: boolean) {
  const [leaving, setLeaving] = useState(false);
  const disable = usePreventRemove(!leaving && (saving || dirty), ({ repeat }) => {
    if (saving) return;
    showAlert('Discard changes?', 'Your changes haven’t been saved.', [
      { text: 'Keep editing', style: 'cancel' },
      {
        text: 'Discard', style: 'destructive',
        onPress: () => { setLeaving(true); repeat(); },
      },
    ]);
  });

  return () => {
    setLeaving(true);
    disable();
  };
}
