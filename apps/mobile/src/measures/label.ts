import { dayLabel } from '../history/feed';

/** An entry's day: "Today", else "Mon, Nov 30" (with the year when it isn't this one). */
export const entryLabel = (date: string, today: string): string =>
  date === today ? 'Today' : dayLabel(date, today);
