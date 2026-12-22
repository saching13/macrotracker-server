import { confirm } from '@macrotracker/native-ui';
import { useCallback, useState } from 'react';
import { useLiveWorkout } from '../workout/provider';
import { deleteWrites, sessionOf } from './edit';

/**
 * Deleting a finished workout, from any screen that shows it: asks first,
 * then deletes its rows as they are by then (a sync can change them while it
 * asks). `remove` never rejects: it resolves to whether the workout is gone,
 * and `error` says why a delete failed.
 */
export function useDeleteWorkout(): { remove: (id: string) => Promise<boolean>; error: string | null } {
  const { live } = useLiveWorkout();
  const [error, setError] = useState<string | null>(null);
  const remove = useCallback(
    async (id: string) => {
      const asked = live?.getSnapshot().past.workouts.find((w) => w.id === id);
      if (!live || !asked) return false;
      setError(null);
      const yes = await confirm({ title: `Delete “${asked.title}”?`, action: 'Delete', destructive: true });
      if (!yes) return false;
      const session = sessionOf(live.getSnapshot().past, id);
      // Deleted on another phone while it asked.
      if (!session) return true;
      try {
        await live.save(deleteWrites(session));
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
