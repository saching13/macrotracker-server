import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useToday } from '../ui/today';

/*
 * The day the Diary shows, which is also the day Log Food logs to. Every other
 * tab logs to today, and leaving the Diary returns it to today, so the two
 * can't disagree.
 */

/** The params of `/log-food`, and of the screens it opens. */
export interface LogParams {
  /** `YYYY-MM-DD`. Left out: today, whatever day that is when it's logged. Always there with a `time`. */
  date?: string;
  /** `HH:mm`. Left out: the time when it's logged, or midday on another day. */
  time?: string;
  [param: string]: string | undefined;
}

export interface DiaryDate {
  /** The day to show; follows midnight while it's today. */
  date: string;
  isToday: boolean;
  setDate: (date: string) => void;
  goToToday: () => void;
  /** For opening Log Food on this day: `router.push({pathname: '/log-food', params: logParams('08:00')})`. */
  logParams: (time?: string) => LogParams;
}

const Ctx = createContext<DiaryDate | null>(null);

export function DiaryDateProvider({ children }: { children: ReactNode }) {
  const today = useToday();
  // Null follows today, so a Diary left open overnight moves to the new day.
  const [chosen, setChosen] = useState<string | null>(null);
  const setDate = useCallback((date: string) => setChosen(date === today ? null : date), [today]);
  const goToToday = useCallback(() => setChosen(null), []);
  const value = useMemo<DiaryDate>(
    () => ({
      date: chosen ?? today,
      isToday: chosen === null || chosen === today,
      setDate,
      goToToday,
      logParams: (time) => ({
        // A time belongs to the day it was chosen on, also when it's logged past midnight.
        ...(time !== undefined || (chosen !== null && chosen !== today) ? { date: chosen ?? today } : {}),
        ...(time !== undefined ? { time } : {}),
      }),
    }),
    [chosen, today, setDate, goToToday],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDiaryDate(): DiaryDate {
  const value = useContext(Ctx);
  if (!value) throw new Error('useDiaryDate outside DiaryDateProvider');
  return value;
}
