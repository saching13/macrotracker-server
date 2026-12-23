import { mealForTime, MEAL_DEFAULT_TIMES, HM, type Meal } from '@macrotracker/shared';

/*
 * The phone's local dates and times of day, from `Date`'s own local fields, so
 * they always follow the phone's current time zone.
 */

const two = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD`, local. */
export const localDate = (d: Date) =>
  `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** `HH:mm`, local. */
export const localTime = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

/** When something logged to `date` was eaten, if nobody says: now when it's today, else midday. */
export const defaultTime = (date: string, now: Date) => (localDate(now) === date ? localTime(now) : '12:00');

/**
 * When an entry sits on its day. Entries from before times were kept use the
 * local time they were made, if that was on the day itself, else a typical
 * time for their meal. (Port of the current app's `entryTime`.)
 */
export function entryTime(e: {
  logged_time: string | null;
  local_date: string;
  created_at: string;
  meal: string;
}): string {
  if (e.logged_time !== null && HM.test(e.logged_time)) return e.logged_time;
  const created = new Date(e.created_at);
  if (!Number.isNaN(created.getTime()) && localDate(created) === e.local_date) return localTime(created);
  return MEAL_DEFAULT_TIMES[e.meal as Meal] ?? '12:00';
}

export { mealForTime };
