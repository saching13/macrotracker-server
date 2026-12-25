import { notify } from '@macrotracker/native-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { UNDO_MS } from '../diary/use-delete-entry';
import { messageOf } from '../log/logging';
import { useSession } from '../session';

/**
 * Deleting rows of a list, with Undo, as `useDeleteEntry` does for the diary:
 * for a few seconds after the last one, or as long as a screen reader is on,
 * and only for the account they were deleted from.
 */
export function useDeleteWithUndo<T, D>({
  noun,
  del,
  restore,
}: {
  /** What one is called: "Weigh-in". */
  noun: string;
  /** Returns what `restore` needs, or null when it was already gone. The same function each time, as `restore`. */
  del: (item: T) => Promise<D | null>;
  restore: (deleted: D) => Promise<void>;
}) {
  const { userId } = useSession();
  const [all, setDeleted] = useState<readonly { row: D; account: string | null }[]>([]);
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
    async (item: T): Promise<boolean> => {
      try {
        const row = await del(item);
        if (row !== null) {
          setDeleted((now) => [...now, { row, account: userId }]);
          AccessibilityInfo.announceForAccessibility(`${noun} deleted`);
        }
        return true;
      } catch (e) {
        notify('Couldn’t Delete', messageOf(e));
        return false;
      }
    },
    [del, noun, userId],
  );

  const undo = useCallback(async () => {
    const rows = last.current;
    // At once, so a second tap finds nothing to bring back.
    last.current = [];
    setDeleted([]);
    let back = 0;
    try {
      for (const { row } of rows) {
        await restore(row);
        back++;
      }
    } catch (e) {
      setDeleted((now) => [...rows.slice(back), ...now]);
      notify('Couldn’t Undo', messageOf(e));
    }
  }, [restore]);

  const n = deleted.length;
  const message = n === 0 ? null : n === 1 ? `${noun} deleted` : `${n} ${noun.toLowerCase()}s deleted`;
  return { message, remove, undo };
}
