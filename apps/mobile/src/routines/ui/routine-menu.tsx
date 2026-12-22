import { type MenuItem, confirm } from '@macrotracker/native-ui';
import { useRouter } from 'expo-router';
import type { LocalWrite } from '../../sync/types';
import type { LiveWorkout } from '../../workout/live';
import { deleteRoutineWrites, loadRoutine } from '../editor';
import { groupRoutines, moveRoutine } from '../list';

/**
 * A routine's menu, the same on the Workout tab and the routine's own screen
 * (which has Edit in its bar, so it leaves that item out). An item acts on the
 * routines as they are when it's pressed: a sync can change them while the
 * menu, or its confirmation, is open.
 */
export function useRoutineMenu({
  live,
  save,
  onDeleted,
}: {
  live: LiveWorkout;
  /** Whether the writes were saved; it shows the error itself and never rejects. */
  save: (writes: LocalWrite[]) => Promise<boolean>;
  onDeleted?: () => void;
}): (routineId: string) => MenuItem[] {
  const router = useRouter();
  const find = (id: string) => live.getSnapshot().routines.find((r) => r.id === id);
  const move = (id: string, by: -1 | 1) => {
    const now = live.getSnapshot();
    void save(moveRoutine(now.folders, now.routines, id, by));
  };
  const remove = async (id: string) => {
    const routine = find(id);
    if (!routine) return;
    const yes = await confirm({
      title: `Delete “${routine.title}”?`,
      message: 'Workouts done from it are kept.',
      action: 'Delete',
      destructive: true,
    });
    if (!yes) return;
    // Its rows as stored now, a set synced in meanwhile included.
    const draft = loadRoutine(live.getSnapshot(), id);
    if (!draft || (await save(deleteRoutineWrites(draft)))) onDeleted?.();
  };
  return (id) => {
    const { folders, routines } = live.getSnapshot();
    const siblings =
      groupRoutines(folders, routines).find((g) => g.routines.some((r) => r.id === id))?.routines ?? [];
    return [
      {
        key: 'edit',
        title: 'Edit',
        icon: 'edit',
        // For a routine that's gone, the editor would start a new one.
        onPress: () => {
          if (find(id)) router.push({ pathname: '/routines/[id]/edit', params: { id } });
        },
      },
      {
        key: 'folder',
        title: 'Move to Folder',
        icon: 'folder',
        onPress: () => {
          if (find(id)) router.push({ pathname: '/move-routine', params: { id } });
        },
      },
      {
        key: 'up',
        title: 'Move Up',
        icon: 'up',
        disabled: siblings[0]?.id === id,
        onPress: () => move(id, -1),
      },
      {
        key: 'down',
        title: 'Move Down',
        icon: 'down',
        disabled: siblings.at(-1)?.id === id,
        onPress: () => move(id, 1),
      },
      {
        key: 'delete',
        title: 'Delete Routine',
        icon: 'trash',
        destructive: true,
        section: 1,
        onPress: () => void remove(id),
      },
    ];
  };
}
