import {
  type LoggedWorkout,
  type StatsContext,
  type WeekStart,
  type WorkoutPr,
  addDays,
  personalRecords,
  weekStartOf,
  workoutTotals,
} from '@macrotracker/shared';

/*
 * The workout feed: finished workouts, newest first, grouped by week, each
 * card with its duration, volume, working sets and PR count. Everything is
 * derived from the local rows through the shared statistics, never stored, so
 * editing a past workout changes its card and the PRs of the ones after it.
 */

export interface FeedCard {
  id: string;
  title: string;
  local_date: string;
  started_at: string;
  duration_s: number;
  volume_kg: number;
  /** Working sets. */
  sets: number;
  prs: number;
  /** "3 × Bench Press (Barbell)" lines, in order. */
  exercises: { title: string; sets: number }[];
}

export interface FeedWeek {
  /** The week's first day. */
  start: string;
  label: string;
  cards: FeedCard[];
}

export const isFinished = (w: Pick<LoggedWorkout, 'ended_at'>) => w.ended_at !== null;

/** Newest first, as the server's feed: local date, then start instant, then id. */
export function newestFirst<W extends Pick<LoggedWorkout, 'id' | 'local_date' | 'started_at'>>(
  ws: readonly W[],
): W[] {
  return [...ws].sort(
    (a, b) =>
      (a.local_date < b.local_date ? 1 : a.local_date > b.local_date ? -1 : 0) ||
      Date.parse(b.started_at) - Date.parse(a.started_at) ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
}

/** Every finished workout's PRs, by workout id (judged against all earlier finished ones). */
export function historyPrs(history: readonly LoggedWorkout[], ctx: StatsContext): Map<string, WorkoutPr[]> {
  return personalRecords(history.filter(isFinished), ctx);
}

/** The finished workouts as feed cards, newest first. */
export function feedCards(
  history: readonly LoggedWorkout[],
  ctx: StatsContext,
  prs: ReadonlyMap<string, readonly WorkoutPr[]> = historyPrs(history, ctx),
): FeedCard[] {
  return newestFirst(history.filter(isFinished)).map((w) => {
    const t = workoutTotals(w, ctx);
    return {
      id: w.id,
      title: w.title,
      local_date: w.local_date,
      started_at: w.started_at,
      duration_s: t.duration_s,
      volume_kg: t.volume_kg,
      sets: t.sets,
      prs: prs.get(w.id)?.length ?? 0,
      exercises: w.exercises.map((e) => ({ title: e.title, sets: e.sets.length })),
    };
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const monthOf = (date: string) => Number(date.slice(5, 7)) - 1;
const dayOf = (date: string) => Number(date.slice(8, 10));

/** "Dec 1", with the year when it isn't the year of `today`: "Dec 1, 2025". */
export function shortDate(date: string, today: string | null = null): string {
  const base = `${MONTHS[monthOf(date)]} ${dayOf(date)}`;
  return today !== null && date.slice(0, 4) === today.slice(0, 4) ? base : `${base}, ${date.slice(0, 4)}`;
}

/** "Mon, Dec 1" (with the year when it isn't today's). */
export function dayLabel(date: string, today: string): string {
  const weekday = WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;
  return `${weekday}, ${shortDate(date, today)}`;
}

/** "December 2026". */
export const monthLabel = (month: string) => `${MONTHS_LONG[monthOf(`${month}-01`)]} ${month.slice(0, 4)}`;

/** "This week", "Last week", or the week's span: "Nov 17 – 23", "Nov 24 – Dec 1", "Nov 3 – 9, 2025", "Dec 29, 2025 – Jan 4, 2026". */
export function weekLabel(start: string, today: string, weekStart: WeekStart): string {
  const current = weekStartOf(today, weekStart);
  if (start === current) return 'This week';
  if (start === addDays(current, -7)) return 'Last week';
  const end = addDays(start, 6);
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${shortDate(start)} – ${shortDate(end)}`;
  const to = monthOf(start) === monthOf(end) ? String(dayOf(end)) : shortDate(end, end);
  const year = end.slice(0, 4) === today.slice(0, 4) ? '' : `, ${end.slice(0, 4)}`;
  return `${shortDate(start, start)} – ${to}${year}`;
}

/** Cards (newest first) grouped by the week of their local date, newest week first. */
export function groupByWeek(cards: readonly FeedCard[], weekStart: WeekStart, today: string): FeedWeek[] {
  const out: FeedWeek[] = [];
  for (const c of newestFirst(cards)) {
    const start = weekStartOf(c.local_date, weekStart);
    const last = out.at(-1);
    if (last && last.start === start) last.cards.push(c);
    else out.push({ start, label: weekLabel(start, today, weekStart), cards: [c] });
  }
  return out;
}
