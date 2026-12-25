import { useCallback, useEffect, useRef } from 'react';
import { usePhotoState, usePhotoSyncRun } from '../photos/provider';
import { MoveProblem } from './problem';

/** How long to wait for a sync that hasn't begun. */
const START_MS = 30_000;

/**
 * Syncs the photos' rows. Call it to start, and what it returns to wait for
 * the end: only then is it known which photos the account has, and which
 * were deleted. A server without photos has none.
 */
export function useSyncedPhotos(): () => () => Promise<void> {
  const state = usePhotoState();
  const run = usePhotoSyncRun();
  const latest = useRef({ state, run });
  const changed = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = { state, run };
    changed.current?.();
  }, [state, run]);

  return useCallback(() => {
    const from = Date.now();
    latest.current.run?.syncNow();
    return async () => {
      for (;;) {
        const { state, run } = latest.current;
        if (state === 'other-account' || state === 'error') throw notOpen();
        if (state === 'ready' && run) {
          if (run.phase === 'idle') {
            if (!run.served) return;
            if (run.lastSyncedAt !== null && Date.parse(run.lastSyncedAt) >= from) return;
          } else if (run.phase !== 'syncing') {
            throw notSynced();
          }
        }
        const more = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), START_MS);
          changed.current = () => {
            clearTimeout(timer);
            resolve(true);
          };
        });
        changed.current = null;
        if (!more && latest.current.run?.phase !== 'syncing') throw notSynced();
      }
    };
  }, []);
}

const notOpen = () =>
  new MoveProblem(
    'Your Photos Aren’t Open',
    'Open Photos in Body to see why, then choose the folder again. Keep the old app: its photos are only there.',
  );

const notSynced = () =>
  new MoveProblem(
    'Your Photos Couldn’t Be Synced',
    'So it isn’t known which ones your account has already, and none were copied. Try again in a moment: choose the folder again. Keep the old app: its photos are only there.',
  );
