import { useCallback, useEffect, useRef } from 'react';
import { useSyncStatus } from './provider';

/**
 * Why a sync didn't finish: the server can't be reached, it went wrong (the
 * detail says how), this phone's data isn't open yet, or the screen was closed.
 */
export type Unfinished = 'offline' | 'error' | 'not-ready' | 'closed';

/** Syncs now and waits for the end of it; rejects with what `problem` makes of why it didn't work. */
export function useFinishedSync(
  problem: (why: Unfinished, detail: string | null) => Error,
): () => Promise<void> {
  const sync = useSyncStatus();
  const words = useRef(problem);
  words.current = problem;
  const waiting = useRef<{ from: number; done: (e: Error | null) => void } | null>(null);

  const settle = (e: Error | null) => {
    waiting.current?.done(e);
    waiting.current = null;
  };
  const fail = (why: Unfinished, detail: string | null = null) => settle(words.current(why, detail));

  // Starting a sync says `syncing` at once, so any other phase seen here is how it ended.
  const { phase, lastSyncedAt, pending, error, available } = sync;
  useEffect(() => {
    const w = waiting.current;
    if (!w || (available && phase === 'syncing')) return;
    if (available && phase === 'idle') {
      // A run sends only so much. While more waits, another one follows.
      if (pending > 0) return;
      if (lastSyncedAt !== null && Date.parse(lastSyncedAt) >= w.from) settle(null);
      return;
    }
    if (phase === 'offline' || !available) fail('offline');
    else fail('error', error?.message);
  }, [phase, lastSyncedAt, pending, error, available]);

  useEffect(() => () => fail('closed'), []);

  const { syncNow } = sync;
  return useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        waiting.current = { from: Date.now(), done: (e) => (e ? reject(e) : resolve()) };
        if (available) syncNow();
        else fail('not-ready');
      }),
    [syncNow, available],
  );
}
