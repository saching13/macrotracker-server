import { addDays, type WeekStart, weekStartOf } from '@macrotracker/shared/fitness';
import { fmtDate } from './common';

/*
 * Dates on the history pages, worded and shaded as on the phone
 * (apps/mobile/src/history/feed.ts and calendar.ts).
 */

const shortFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDate = (date: string) => shortFormat.format(new Date(`${date}T00:00:00Z`));
const yearOf = (date: string) => date.slice(0, 4);

/** "Mon, Dec 21", with the year when it isn't today's. */
export const dayLabel = (date: string, today: string) =>
  yearOf(date) === yearOf(today) ? fmtDate(date) : `${fmtDate(date)}, ${yearOf(date)}`;

/** "This Week", "Last Week", or its days: "Nov 17 – 23", "Nov 24 – Dec 1", "Dec 29, 2025 – Jan 4, 2026". */
export function weekLabel(start: string, today: string, weekStart: WeekStart): string {
  const current = weekStartOf(today, weekStart);
  if (start === current) return 'This Week';
  if (start === addDays(current, -7)) return 'Last Week';
  const end = addDays(start, 6);
  if (yearOf(start) !== yearOf(end)) {
    return `${shortDate(start)}, ${yearOf(start)} – ${shortDate(end)}, ${yearOf(end)}`;
  }
  const to = start.slice(0, 7) === end.slice(0, 7) ? String(Number(end.slice(8))) : shortDate(end);
  return `${shortDate(start)} – ${to}${yearOf(end) === yearOf(today) ? '' : `, ${yearOf(end)}`}`;
}

/** The month (`YYYY-MM`) `n` months after `month`. */
export function shiftMonth(month: string, n: number): string {
  const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${String(Math.floor(at / 12)).padStart(4, '0')}-${String((at % 12) + 1).padStart(2, '0')}`;
}

/** A month's first and last day. */
export const monthRange = (month: string) => ({
  from: `${month}-01`,
  to: addDays(`${shiftMonth(month, 1)}-01`, -1),
});

/** The month in whole weeks; null for the days of the months around it. */
export function monthGrid(month: string, weekStart: WeekStart): (string | null)[][] {
  const { from, to } = monthRange(month);
  const weeks: (string | null)[][] = [];
  for (let d = weekStartOf(from, weekStart); d <= to; d = addDays(d, 7)) {
    weeks.push(
      Array.from({ length: 7 }, (_, i) => addDays(d, i)).map((x) => (x < from || x > to ? null : x)),
    );
  }
  return weeks;
}

/** 0 without a workout, else 1 to 4: the day's working sets against the busiest day's. */
export function heatLevel(day: { workouts: number; sets: number } | undefined, busiest: number): number {
  if (!day || day.workouts === 0) return 0;
  if (busiest <= 0) return 1;
  return Math.min(4, Math.max(1, Math.ceil((day.sets / busiest) * 4)));
}
