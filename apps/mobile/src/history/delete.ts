import { confirm, notify } from '@macrotracker/native-ui';
import { useCallback } from 'react';
import { useLiveWorkout } from '../workout/provider';
import { deleteWrites, sessionOf } from './edit';

/**
 * Deleting a finished workout, from any screen that shows it: asks first,
 * then deletes its rows as they are by then (a sync can change them while it
 * asks). `remove` never rejects: it says why a delete failed, and resolves to
 * whether the workout is gone.
 */
export function useDeleteWorkout(): (id: string) => Promise<boolean> {
  const { live } = useLiveWorkout();
  return useCallback(
    async (id: string) => {
      const asked = live?.getSnapshot().past.workouts.find((w) => w.id === id);
      if (!live || !asked) return false;
      const yes = await confirm({ title: `Delete “${asked.title}”?`, action: 'Delete', destructive: true });
      if (!yes) return false;
      const session = sessionOf(live.getSnapshot().past, id);
      // Deleted on another phone while it asked.
      if (!session) return true;
      try {
        await live.save(deleteWrites(session));
        return true;
      } catch (e) {
        notify('Couldn’t Delete', e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [live],
  );
}
