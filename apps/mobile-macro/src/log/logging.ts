import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PickedItem } from '../data/types';
import { routes } from '../navigation/routes';
import { defaultTime, localDate } from '../time';
import { useLogBasket } from './basket';
import type { LogParams } from './diary-date';

/** What to show for something thrown. */
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Logging {
  /** Logs what's picked, and `extra`, then closes Log Food and whatever is over it. */
  logAll: (extra?: readonly PickedItem[]) => Promise<void>;
  /** Picks this too and goes back to the list. */
  addAnother: (item: PickedItem) => void;
  /** Being saved, or done and closing. */
  busy: boolean;
  /** Why it couldn't be saved. Everything is still picked. */
  error: string | null;
}

/** Log Food's two ways on, from it and from the screens over it. Each works once, however often it's tapped. */
export function useLogging(log: LogParams): Logging {
  const router = useRouter();
  const basket = useLogBasket();
  const finished = useRef(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // From an effect: by then the basket is empty, and Log Food doesn't ask about it.
  useEffect(() => {
    if (!done) return;
    if (router.canDismiss()) router.dismissAll();
    else router.replace('/');
  }, [done, router]);

  const logAll = async (extra: readonly PickedItem[] = []) => {
    if (finished.current) return;
    setError(null);
    try {
      const ids = await basket.log(log, extra);
      if (ids.length === 0) return; // a second tap: the first one is still saving
      finished.current = true;
      setDone(true);
    } catch (e) {
      setError(messageOf(e));
    }
  };
  const addAnother = (item: PickedItem) => {
    if (finished.current || basket.logging) return;
    finished.current = true;
    basket.add(item);
    router.dismissTo(routes.logFood(log));
  };
  return { logAll, addAnother, busy: basket.logging || done, error };
}

/** When things will be logged: the time chosen, else now, or midday on another day. */
export function useLogTime({ date, time }: LogParams): string {
  const read = useCallback(() => {
    const now = new Date();
    return defaultTime(date ?? localDate(now), now);
  }, [date]);
  const [now, setNow] = useState(read);
  useEffect(() => {
    setNow(read());
    const timer = setInterval(() => setNow(read()), 5_000);
    return () => clearInterval(timer);
  }, [read]);
  return time ?? now;
}
