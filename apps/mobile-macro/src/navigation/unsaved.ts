import { confirm } from '@macrotracker/native-ui';
import { usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

/**
 * Asks before an editor with unsaved changes closes (Back, a swipe, or the
 * whole sheet). Returns how to leave without asking, after saving.
 */
export function useUnsavedChanges(
  dirty: boolean,
  {
    title = 'Discard Changes?',
    message = 'Your changes haven’t been saved.',
    action = 'Discard Changes',
  } = {},
): (go: () => void) => void {
  // The navigation runs from an effect: the guard must be off by then.
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  usePreventRemove(dirty && !leaving, ({ repeat }) => {
    void confirm({
      title,
      message,
      action,
      destructive: true,
    }).then((ok) => {
      if (ok) setLeaving(() => repeat);
    });
  });
  useEffect(() => leaving?.(), [leaving]);
  return useCallback((go: () => void) => setLeaving(() => go), []);
}
