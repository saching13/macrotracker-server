import { fromDay, toDay, weekdayOf } from '../engine/local-date.js';
import type { WeekStart } from './enums.js';

/**
 * Local calendar days (`YYYY-MM-DD`) for the statistics. Every bucket is a
 * workout's `local_date` (the user's day when it started), never UTC, so a
 * late-night workout stays in its day, week, month and year.
 */

export const STAT_BUCKETS = ['week', 'month', 'year'] as const;
export type StatBucket = (typeof STAT_BUCKETS)[number];

/**
 * The local dates the statistics accept. Day arithmetic only works on
 * four-digit years, and a year bucket of 9998 still ends inside 9999.
 */
export const MIN_STAT_DATE = '1900-01-01';
export const MAX_STAT_DATE = '9998-12-31';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A well-formed local date between MIN_STAT_DATE and MAX_STAT_DATE. */
export const isStatDate = (d: string): boolean =>
  LOCAL_DATE.test(d) && d >= MIN_STAT_DATE && d <= MAX_STAT_DATE;

/**
 * The longest range, in days, a bucketed series (trend, muscle sets) may
 * cover: about 10 years of weeks (~520 points), 50 years of months (600)
 * and 200 years of years. A longer explicit range is a 400; a range taken
 * from the data is cut to its last `MAX_BUCKET_SPAN_DAYS` days.
 */
export const MAX_BUCKET_SPAN_DAYS: Readonly<Record<StatBucket, number>> = {
  week: 3653,
  month: 18_263,
  year: 73_050,
};

/** The most buckets `bucketStarts` makes, whatever it's given (a backstop). */
export const MAX_BUCKETS = 10_000;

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

/** The first day of the bucket after the one starting on `start`; a RangeError past year 9999. */
export function nextBucketStart(start: string, bucket: StatBucket): string {
  if (bucket === 'week') return addDays(start, 7);
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7));
  const next =
    bucket === 'year' || m === 12
      ? `${String(y + 1).padStart(4, '0')}-01-01`
      : `${start.slice(0, 4)}-${String(m + 1).padStart(2, '0')}-01`;
  if (!LOCAL_DATE.test(next)) throw new RangeError(`no bucket after ${start}`);
  return next;
}

/** The last day of the bucket starting on `start`. */
export const bucketEnd = (start: string, bucket: StatBucket): string =>
  addDays(nextBucketStart(start, bucket), -1);

/**
 * Every bucket start from the one holding `from` to the one holding `to`,
 * oldest first. Compares day numbers, and throws a RangeError rather than
 * make more than MAX_BUCKETS.
 */
export function bucketStarts(from: string, to: string, bucket: StatBucket, weekStart: WeekStart): string[] {
  const out: string[] = [];
  const last = toDay(bucketStart(to, bucket, weekStart));
  let b = bucketStart(from, bucket, weekStart);
  while (toDay(b) <= last) {
    if (out.length >= MAX_BUCKETS) throw new RangeError(`more than ${MAX_BUCKETS} buckets`);
    out.push(b);
    if (toDay(b) === last) break;
    b = nextBucketStart(b, bucket);
  }
  return out;
}

/** Whether a range is short enough for a series of `bucket`s (see MAX_BUCKET_SPAN_DAYS). */
export const bucketSpanOk = (from: string, to: string, bucket: StatBucket): boolean =>
  daysBetween(from, to) < MAX_BUCKET_SPAN_DAYS[bucket];

/**
 * A range taken in part from the data, made safe for a series: kept within
 * MIN_STAT_DATE–MAX_STAT_DATE and cut to MAX_BUCKET_SPAN_DAYS, keeping the
 * side the caller gave (`keep`): from `from` on, or up to `to`.
 */
export function boundedBucketRange(
  range: { from: string; to: string },
  bucket: StatBucket,
  keep: 'from' | 'to',
): { from: string; to: string } {
  const clamp = (d: string) => (d < MIN_STAT_DATE ? MIN_STAT_DATE : d > MAX_STAT_DATE ? MAX_STAT_DATE : d);
  const from = clamp(range.from);
  const to = clamp(range.to);
  const span = MAX_BUCKET_SPAN_DAYS[bucket] - 1;
  // Only stepped when too long, so the step lands between `from` and `to`.
  if (daysBetween(from, to) <= span) return { from, to };
  return keep === 'from' ? { from, to: addDays(from, span) } : { from: addDays(to, -span), to };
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
