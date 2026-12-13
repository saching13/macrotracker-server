import { fromDay, toDay, weekdayOf } from '../engine/local-date.js';
import type { WeekStart } from './enums.js';

/**
 * Local calendar days (`YYYY-MM-DD`) for the statistics. Every bucket is a
 * workout's `local_date` (the user's day when it started), never UTC, so a
 * late-night workout stays in its day, week, month and year.
 */

export const STAT_BUCKETS = ['week', 'month', 'year'] as const;
export type StatBucket = (typeof STAT_BUCKETS)[number];

export const addDays = (date: string, n: number): string => fromDay(toDay(date) + n);

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export const daysBetween = (a: string, b: string): number => toDay(b) - toDay(a);

/** The first day of the week holding `date`. */
export function weekStartOf(date: string, weekStart: WeekStart): string {
  const day = toDay(date);
  const weekday = weekdayOf(day); // 1 = Monday … 7 = Sunday
  const back = weekStart === 'mon' ? weekday - 1 : weekday % 7;
  return fromDay(day - back);
}

/** The first day of the bucket holding `date`. */
export function bucketStart(date: string, bucket: StatBucket, weekStart: WeekStart): string {
  if (bucket === 'week') return weekStartOf(date, weekStart);
  if (bucket === 'month') return `${date.slice(0, 7)}-01`;
  return `${date.slice(0, 4)}-01-01`;
}

/** The first day of the bucket after the one starting on `start`. */
export function nextBucketStart(start: string, bucket: StatBucket): string {
  if (bucket === 'week') return addDays(start, 7);
  const y = Number(start.slice(0, 4));
  if (bucket === 'year') return `${String(y + 1).padStart(4, '0')}-01-01`;
  const m = Number(start.slice(5, 7));
  return m === 12
    ? `${String(y + 1).padStart(4, '0')}-01-01`
    : `${start.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01`;
}

/** The last day of the bucket starting on `start`. */
export const bucketEnd = (start: string, bucket: StatBucket): string =>
  addDays(nextBucketStart(start, bucket), -1);

/** Every bucket start from the one holding `from` to the one holding `to`, oldest first. */
export function bucketStarts(from: string, to: string, bucket: StatBucket, weekStart: WeekStart): string[] {
  const out: string[] = [];
  const last = bucketStart(to, bucket, weekStart);
  for (let b = bucketStart(from, bucket, weekStart); b <= last; b = nextBucketStart(b, bucket)) out.push(b);
  return out;
}

/** The week starts that hold at least one of `dates`. */
const weeksOf = (dates: Iterable<string>, weekStart: WeekStart) =>
  new Set([...dates].map((d) => weekStartOf(d, weekStart)));

/**
 * Consecutive weeks with at least one workout, up to the week holding
 * `today`. The current week doesn't break the streak until it's over: with
 * nothing yet this week, the streak is the run that ended last week.
 * Dates after `today` are ignored.
 */
export function weekStreak(dates: Iterable<string>, today: string, weekStart: WeekStart): number {
  const weeks = weeksOf(
    [...dates].filter((d) => d <= today),
    weekStart,
  );
  let week = weekStartOf(today, weekStart);
  if (!weeks.has(week)) week = addDays(week, -7);
  let n = 0;
  while (weeks.has(week)) {
    n++;
    week = addDays(week, -7);
  }
  return n;
}

/** The longest run of consecutive weeks with at least one workout among `dates`. */
export function longestWeekStreak(dates: Iterable<string>, weekStart: WeekStart): number {
  const weeks = [...weeksOf(dates, weekStart)].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const w of weeks) {
    run = prev !== null && addDays(prev, 7) === w ? run + 1 : 1;
    best = Math.max(best, run);
    prev = w;
  }
  return best;
}

/** Whole years from `birth` to `on` (an age). */
export function yearsBetween(birth: string, on: string): number {
  const years = Number(on.slice(0, 4)) - Number(birth.slice(0, 4));
  return on.slice(5) < birth.slice(5) ? years - 1 : years;
}
