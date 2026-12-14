import {
  type CalendarDay,
  type LoggedWorkout,
  type StatsContext,
  type WeekStart,
  addDays,
  longestWeekStreak,
  trainingCalendar,
  weekStartOf,
  weekStreak,
} from '@macrotracker/shared';
import { isFinished } from './feed';

/*
 * The training calendar: a month grid of the days trained, shaded by how
 * much was done, with the streak in weeks. The days come from the shared
 * analytics (`trainingCalendar`, by each workout's local date) and the
 * streaks from the shared dates (`weekStreak`), over the finished workouts on
 * the phone.
 */

export interface CalendarCell {
  date: string;
  /** In the month shown (the grid pads with the days around it). */
  inMonth: boolean;
  isToday: boolean;
  /** 0: no workout; 1–4: how much was done that day, against the month's busiest day. */
  level: 0 | 1 | 2 | 3 | 4;
  day: CalendarDay | null;
}

export interface CalendarMonth {
  /** `YYYY-MM`. */
  month: string;
  /** Weeks of seven cells, starting on the week start. */
  weeks: CalendarCell[][];
  /** Days trained in the month. */
  trainedDays: number;
  workouts: number;
  /** Consecutive weeks with a workout, up to today's. */
  streakWeeks: number;
  longestStreakWeeks: number;
}

/** The weekday headers for a week start ("M T W…"). */
export function weekdayHeaders(weekStart: WeekStart): string[] {
  const mon = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return weekStart === 'mon' ? mon : ['S', ...mon.slice(0, 6)];
}

/** `YYYY-MM` of a date. */
export const monthOf = (date: string) => date.slice(0, 7);

/** The month `n` months after `month` (negative: before). */
export function shiftMonth(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const year = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${String(year).padStart(4, '0')}-${String(mm + 1).padStart(2, '0')}`;
}

/** The last day of a month. */
const lastDayOf = (month: string) => addDays(`${shiftMonth(month, 1)}-01`, -1);

/** The dates of the month's grid: whole weeks from the week holding the 1st to the week holding the last day. */
export function monthGrid(month: string, weekStart: WeekStart): string[][] {
  const first = weekStartOf(`${month}-01`, weekStart);
  const last = lastDayOf(month);
  const weeks: string[][] = [];
  for (let d = first; d <= last; d = addDays(d, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  }
  return weeks;
}

/** Shade: working sets against the month's busiest day, in four steps (a day with any workout is at least 1). */
export function heatLevel(day: CalendarDay | null, busiest: number): CalendarCell['level'] {
  if (!day || day.workouts === 0) return 0;
  if (busiest <= 0) return 1;
  const share = day.sets / busiest;
  return share > 0.75 ? 4 : share > 0.5 ? 3 : share > 0.25 ? 2 : 1;
}

export function calendarMonth(
  history: readonly LoggedWorkout[],
  ctx: StatsContext,
  month: string,
  weekStart: WeekStart,
  today: string,
): CalendarMonth {
  const finished = history.filter(isFinished);
  const grid = monthGrid(month, weekStart);
  const from = grid[0]![0]!;
  const to = grid.at(-1)!.at(-1)!;
  const days = new Map(trainingCalendar(finished, ctx, { from, to }).map((d) => [d.date, d]));
  const inMonth = [...days.values()].filter((d) => monthOf(d.date) === month);
  const busiest = Math.max(0, ...inMonth.map((d) => d.sets));
  const dates = finished.map((w) => w.local_date);
  return {
    month,
    weeks: grid.map((week) =>
      week.map((date) => {
        const day = days.get(date) ?? null;
        return {
          date,
          inMonth: monthOf(date) === month,
          isToday: date === today,
          level: heatLevel(day, busiest),
          day,
        };
      }),
    ),
    trainedDays: inMonth.length,
    workouts: inMonth.reduce((n, d) => n + d.workouts, 0),
    streakWeeks: weekStreak(dates, today, weekStart),
    longestStreakWeeks: longestWeekStreak(dates, weekStart),
  };
}
