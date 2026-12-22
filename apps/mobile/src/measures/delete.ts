import { confirm } from '@macrotracker/native-ui';
import { useCallback, useState } from 'react';
import { localDateOf } from '../workout/live';
import { useLiveWorkout } from '../workout/provider';
import { entryLabel } from './label';
import { deleteDateWrites } from './measures';

/**
 * Deleting a day's measurements: asks first, then deletes every row on the
 * date as they are by then (a sync can change them while it asks). `remove`
 * never rejects: it resolves to whether the day is gone, and `error` says why
 * a delete failed.
 */
export function useDeleteEntry(): { remove: (date: string) => Promise<boolean>; error: string | null } {
  const { live } = useLiveWorkout();
  const [error, setError] = useState<string | null>(null);
  const remove = useCallback(
    async (date: string) => {
      if (!live) return false;
      setError(null);
      const yes = await confirm({
        title: `Delete the entry for ${entryLabel(date, localDateOf(Date.now()))}?`,
        action: 'Delete Entry',
        destructive: true,
      });
      if (!yes) return false;
      try {
        // Nothing to write when it was deleted on another phone while it asked.
        await live.save(deleteDateWrites(date, live.getSnapshot().measurements));
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [live],
  );
  return { remove, error };
}
