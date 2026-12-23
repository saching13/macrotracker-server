import { useCallback, useEffect, useRef } from 'react';
import { useSyncStatus } from '../sync/provider';
import { MoveProblem } from './problem';

/** Syncs now and waits for the end of it; rejects with what to do when it didn't work. */
export function useFinishedSync(): () => Promise<void> {
  const sync = useSyncStatus();
  const waiting = useRef<{ from: number; done: (problem: MoveProblem | null) => void } | null>(null);

  const settle = (problem: MoveProblem | null) => {
    waiting.current?.done(problem);
    waiting.current = null;
  };

  // Starting a sync says `syncing` at once, so any other phase seen here is how it ended.
  const { phase, lastSyncedAt, error, available } = sync;
  useEffect(() => {
    const w = waiting.current;
    if (!w || (available && phase === 'syncing')) return;
    if (available && phase === 'idle') {
      if (lastSyncedAt !== null && Date.parse(lastSyncedAt) >= w.from) settle(null);
      return;
    }
    settle(
      phase === 'offline' || !available
        ? new MoveProblem(
            'Your Account Couldn’t Be Reached',
            'The check needs the latest from your server. Make sure this iPhone is online and the server is running, then choose the folder again.',
          )
        : new MoveProblem(
            'Your Account Couldn’t Be Synced',
            `The check needs a finished sync${error ? `: ${error.message}` : ''}. Open Settings to see about it, then choose the folder again.`,
          ),
    );
  }, [phase, lastSyncedAt, error, available]);

  useEffect(() => () => settle(new MoveProblem('Stopped', 'The screen was closed.')), []);

  const { syncNow } = sync;
  return useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        waiting.current = { from: Date.now(), done: (problem) => (problem ? reject(problem) : resolve()) };
        if (!available) {
          settle(
            new MoveProblem('Your Account Isn’t Ready Yet', 'Wait a moment, then choose the folder again.'),
          );
          return;
        }
        syncNow();
      }),
    [syncNow, available],
  );
}
