/* Dates as the photo screens say them (Fitness's history says them the same way). */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Dec 1", with the year when it isn't the year of `today`: "Dec 1, 2025". */
export function shortDate(date: string, today: string | null = null): string {
  const base = `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
  return today !== null && date.slice(0, 4) === today.slice(0, 4) ? base : `${base}, ${date.slice(0, 4)}`;
}

/** "Mon, Dec 1" (with the year when it isn't today's). */
export const dayLabel = (date: string, today: string): string =>
  `${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}, ${shortDate(date, today)}`;
