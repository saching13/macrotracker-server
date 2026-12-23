import { notify } from '@macrotracker/native-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useActions } from '../data/provider';
import type { DeletedEntry, DiaryEntry } from '../data/types';
import { useSession } from '../session';

/** How long Undo is offered. */
export const UNDO_MS = 6000;

interface Deleted {
  name: string;
  entry: DeletedEntry;
  /** Whose diary it was in. */
  account: string | null;
}

/**
 * Deleting from the diary, with Undo for a few seconds after the last one (or
 * as long as a screen reader is on, which needs the time to get there). Undo
 * brings back everything deleted since the offer appeared, for the account it
 * was deleted from only: another one's diary must never get it.
 */
export function useDeleteEntry() {
  const { deleteEntry, restoreEntry } = useActions();
  const { userId } = useSession();
  const [all, setDeleted] = useState<readonly Deleted[]>([]);
  const deleted = useMemo(() => all.filter((d) => d.account === userId), [all, userId]);
  const last = useRef(deleted);
  last.current = deleted;
  useEffect(() => setDeleted((now) => now.filter((d) => d.account === userId)), [userId]);

  useEffect(() => {
    if (deleted.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const start = () => {
      if (live) timer = setTimeout(() => setDeleted([]), UNDO_MS);
    };
    AccessibilityInfo.isScreenReaderEnabled().then((on) => (on ? undefined : start()), start);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [deleted]);

  /** Whether it's gone now. */
  const remove = useCallback(
    async ({ id, name }: DiaryEntry): Promise<boolean> => {
      try {
        const entry = await deleteEntry(id);
        if (entry) {
          setDeleted((now) => [...now, { name, entry, account: userId }]);
          AccessibilityInfo.announceForAccessibility(`${name} deleted`);
        }
        return true;
      } catch (e) {
        notify('Couldn’t Delete', e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [deleteEntry, userId],
  );

  const undo = useCallback(async () => {
    const all = last.current;
    // At once, so a second tap finds nothing to bring back.
    last.current = [];
    setDeleted([]);
    let back = 0;
    try {
      for (const { entry } of all) {
        await restoreEntry(entry);
        back++;
      }
    } catch (e) {
      setDeleted((now) => [...all.slice(back), ...now]);
      notify('Couldn’t Undo', e instanceof Error ? e.message : String(e));
    }
  }, [restoreEntry]);

  const message =
    deleted.length === 0
      ? null
      : deleted.length === 1
        ? `${deleted[0]!.name} deleted`
        : `${deleted.length} foods deleted`;
  return { message, remove, undo };
}
