import { notify } from '@macrotracker/native-ui';
import type { plan } from '@macrotracker/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useActions } from '../data/provider';
import { UNDO_MS } from '../diary/use-delete-entry';
import { messageOf } from '../log/logging';
import { useSession } from '../session';

interface Deleted {
  row: plan.WeightRow;
  /** Whose it was. */
  account: string | null;
}

/**
 * Deleting weigh-ins, with Undo, as `useDeleteEntry` does for the diary: for a
 * few seconds after the last one, or as long as a screen reader is on, and
 * only for the account they were deleted from.
 */
export function useDeleteWeight() {
  const { deleteWeight, restoreWeight } = useActions();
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
    async ({ id }: plan.WeightRow): Promise<boolean> => {
      try {
        const row = await deleteWeight(id);
        if (row) {
          setDeleted((now) => [...now, { row, account: userId }]);
          AccessibilityInfo.announceForAccessibility('Weigh-in deleted');
        }
        return true;
      } catch (e) {
        notify('Couldn’t Delete', messageOf(e));
        return false;
      }
    },
    [deleteWeight, userId],
  );

  const undo = useCallback(async () => {
    const rows = last.current;
    // At once, so a second tap finds nothing to bring back.
    last.current = [];
    setDeleted([]);
    let back = 0;
    try {
      for (const { row } of rows) {
        await restoreWeight(row);
        back++;
      }
    } catch (e) {
      setDeleted((now) => [...rows.slice(back), ...now]);
      notify('Couldn’t Undo', messageOf(e));
    }
  }, [restoreWeight]);

  const n = deleted.length;
  const message = n === 0 ? null : n === 1 ? 'Weigh-in deleted' : `${n} weigh-ins deleted`;
  return { message, remove, undo };
}
