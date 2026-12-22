import { useEffect, useMemo, useState } from 'react';
import { KV, type KeyValue } from '../workout/kv';
import type { WorkoutRow } from '../workout/types';
import type { RoutineGroup } from './list';

/*
 * Which routine folders are open on the Workout tab. A phone's own state:
 * kept in the local database, never synced.
 */

/** Stands for the routines in no folder. */
export const NO_FOLDER = 'none';

export const groupKey = (g: RoutineGroup) => g.folder?.id ?? NO_FOLDER;

/** The first time: the folder of the routine done last, else the first one. */
export function firstOpen(
  groups: readonly RoutineGroup[],
  workouts: readonly Pick<WorkoutRow, 'routine_id' | 'started_at'>[],
): string[] {
  const home = new Map(groups.flatMap((g) => g.routines.map((r) => [r.id, groupKey(g)] as const)));
  let last: { key: string; at: number } | null = null;
  for (const w of workouts) {
    const key = w.routine_id === null ? undefined : home.get(w.routine_id);
    const at = Date.parse(w.started_at);
    if (key !== undefined && (!last || at > last.at)) last = { key, at };
  }
  if (last) return [last.key];
  return groups[0] ? [groupKey(groups[0])] : [];
}

export const toggleOpen = (open: readonly string[], key: string): string[] =>
  open.includes(key) ? open.filter((k) => k !== key) : [...open, key];

/**
 * The stored list without folders that are gone. Their routines are now under
 * Not in a Folder, so that opens in their place.
 */
export function stillOpen(stored: readonly string[], groups: readonly RoutineGroup[]): string[] {
  const keys = new Set([NO_FOLDER, ...groups.map(groupKey)]);
  const open = stored.filter((k) => keys.has(k));
  return open.length < stored.length && !open.includes(NO_FOLDER) ? [...open, NO_FOLDER] : open;
}

/** Null until the person has opened or closed one. */
export const readOpen = (kv: KeyValue) => kv.get<string[]>(KV.openFolders);
export const saveOpen = (kv: KeyValue, open: readonly string[]) => kv.set(KV.openFolders, open);

/** Null until what's stored is read (at once: it's a local database). */
export function useOpenFolders(
  kv: KeyValue,
  groups: readonly RoutineGroup[],
  workouts: readonly WorkoutRow[],
): { open: readonly string[]; toggle: (key: string) => void } | null {
  const [stored, setStored] = useState<string[] | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    readOpen(kv).then(
      (s) => on && setStored(s),
      () => on && setStored(null),
    );
    return () => {
      on = false;
    };
  }, [kv]);
  const first = useMemo(() => firstOpen(groups, workouts), [groups, workouts]);
  if (stored === undefined) return null;
  const open = stored ? stillOpen(stored, groups) : first;
  return {
    open,
    toggle: (key) => {
      const next = toggleOpen(open, key);
      setStored(next);
      // Only this phone's view of the list: not worth an error if it isn't kept.
      saveOpen(kv, next).catch(() => undefined);
    },
  };
}
