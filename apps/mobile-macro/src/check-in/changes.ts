import type { engine, Macros } from '@macrotracker/shared';
import { macrosOf } from '../plan/week-targets';
import { MACROS } from '../ui/format';

export interface DayChange {
  /** 1 (Monday) to 7. */
  weekday: number;
  before: Macros | null;
  after: Macros;
  /** Every number reads the same: they're shown whole. */
  same: boolean;
}

/** Whether two numbers read the same. */
export const sameNumber = (a: number, b: number): boolean => Math.round(a) === Math.round(b);

/** What a check-in does to each weekday's targets, Monday first. */
export const weekChanges = (before: readonly (Macros | null)[], after: engine.WeekPlan): DayChange[] =>
  after.map((targets, i) => {
    const was = before[i] ?? null;
    const now = macrosOf(targets);
    const same =
      was !== null &&
      sameNumber(was.kcal, now.kcal) &&
      MACROS.every(({ key }) => sameNumber(was[key], now[key]));
    return { weekday: i + 1, before: was, after: now, same };
  });
