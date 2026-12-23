import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { localDate } from '../time';

/*
 * Today's local date, kept true while the app is open: past midnight, after a
 * change of time zone or clock, and when the app comes back. One timer for
 * however many screens ask.
 */

const listeners = new Set<() => void>();
let stop: (() => void) | null = null;
let last = '';

/** At the next midnight, and at least every minute: nothing tells the app that the time zone changed. */
function untilNextCheck(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return Math.min(60_000, Math.max(50, midnight - now.getTime() + 50));
}

function start(): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    clearTimeout(timer);
    const today = localDate(new Date());
    if (today !== last) {
      last = today;
      for (const l of [...listeners]) l();
    }
    timer = setTimeout(check, untilNextCheck(new Date()));
  };
  last = localDate(new Date());
  timer = setTimeout(check, untilNextCheck(new Date()));
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') check();
  });
  return () => {
    clearTimeout(timer);
    sub.remove();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stop ??= start();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop?.();
    stop = null;
  };
}

/**
 * Today, `YYYY-MM-DD`. For showing; when something is saved, read the clock at
 * that moment instead (`logFoods` does when it's given no date).
 */
export const useToday = (): string => useSyncExternalStore(subscribe, () => localDate(new Date()));
