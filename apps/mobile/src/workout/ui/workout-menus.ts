import type { MenuItem } from '@macrotracker/native-ui';
import { SET_TYPES } from '@macrotracker/shared';
import { SET_TYPE_TITLE } from '../fields';
import type { SetPatch } from '../session';
import type { WorkoutExerciseRow, WorkoutSetRow } from '../types';

/*
 * The menus of a workout's exercises and sets, the same in the live workout
 * and when editing a past one. What an item does is the screen's.
 */

export function setItems(
  set: WorkoutSetRow,
  on: { change: (patch: SetPatch) => void; copy: (() => void) | null; remove: () => void },
): MenuItem[] {
  return [
    ...SET_TYPES.map((t) => ({
      key: t,
      title: SET_TYPE_TITLE[t],
      checked: t === set.type,
      onPress: () => on.change({ type: t }),
    })),
    {
      key: 'copy',
      title: 'Copy Set',
      icon: 'copy',
      section: 1,
      disabled: on.copy === null,
      onPress: () => on.copy?.(),
    },
    { key: 'delete', title: 'Delete Set', icon: 'trash', destructive: true, section: 1, onPress: on.remove },
  ];
}

export function exerciseItems(
  exercise: WorkoutExerciseRow,
  exercises: readonly WorkoutExerciseRow[],
  on: {
    /** Left out for exercises without weight, and in a past workout. */
    warmups?: () => void;
    swap?: { run: () => void; disabled: boolean };
    move: (by: -1 | 1) => void;
    superset: () => void;
    remove: () => void;
  },
): MenuItem[] {
  const first = exercises[0]?.id === exercise.id;
  const last = exercises.at(-1)?.id === exercise.id;
  const grouped = exercise.superset_group !== null;
  return [
    ...(on.warmups
      ? [{ key: 'warmups', title: 'Add Warm-up Sets', icon: 'warmup' as const, onPress: on.warmups }]
      : []),
    ...(on.swap
      ? [
          {
            key: 'swap',
            title: 'Swap',
            icon: 'swap' as const,
            disabled: on.swap.disabled,
            onPress: on.swap.run,
          },
        ]
      : []),
    { key: 'up', title: 'Move Up', icon: 'up', section: 1, disabled: first, onPress: () => on.move(-1) },
    { key: 'down', title: 'Move Down', icon: 'down', section: 1, disabled: last, onPress: () => on.move(1) },
    {
      key: 'superset',
      title: grouped ? 'Remove from Superset' : 'Superset with Next',
      icon: 'link',
      section: 1,
      disabled: !grouped && last,
      onPress: on.superset,
    },
    { key: 'remove', title: 'Remove', icon: 'trash', destructive: true, section: 2, onPress: on.remove },
  ];
}
