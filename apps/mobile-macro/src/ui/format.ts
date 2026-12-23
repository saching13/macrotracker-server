import { addDays, engine, type Macros } from '@macrotracker/shared';
import type { DiaryEntry } from '../data/types';
import type { DiaryHours } from '../prefs/prefs';
import { localDate, localTime } from '../time';
import { decimalSeparator as separatorOf } from './energy';

/*
 * Every number, time and date the app shows, so the same value reads the same
 * on every screen. The decimal mark, the grouping and the 12- or 24-hour clock
 * follow the phone; the words are English, like the rest of the app. Calories
 * are in energy.ts.
 */

// ── numbers ──

/** What this phone puts before decimals. */
export const decimalSeparator = separatorOf();

const formats = new Map<number, Intl.NumberFormat>();
/** For reading: "1,234.5", with at most this many decimals. */
export function formatNumber(v: number, decimals = 0): string {
  let format = formats.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals });
    formats.set(decimals, format);
  }
  // Something that rounds to 0 from below would read "-0".
  return format.format(Number(v.toFixed(decimals)) === 0 ? 0 : v);
}

/** "1,303". */
export const wholeNumber = (v: number): string => formatNumber(v);

/** This many decimals, or as many more as it takes for something above 0 not to read as 0. */
function enough(v: number, decimals: number): number {
  let d = decimals;
  while (v > 0 && d < 8 && Number(v.toFixed(d)) === 0) d++;
  return d;
}

/** No grouping and no zeros at the end, so what's typed from it reads back. */
const plain = (v: number, decimals: number) =>
  Number(v.toFixed(enough(v, decimals)))
    .toFixed(8)
    .replace(/\.?0+$/, '')
    .replace('.', separatorOf());

/** An amount to read: "1.5", "0.33", "200". A small one gets more decimals, never "0". */
export const amountText = (v: number): string => plain(v, v >= 10 ? 1 : v >= 0.1 || v <= 0 ? 2 : 4);

/** A number a field starts with: more digits than `amountText`, so editing starts close to what's stored. */
export const fieldText = (v: number): string => plain(v, v >= 100 ? 2 : v >= 1 ? 3 : 4);

/** "2 cup", "200 g": an amount and what it's of. */
export const servingText = (amount: number, unit: string | null) =>
  unit ? `${amountText(amount)} ${unit}` : amountText(amount);

/** The same in a list, with a named serving's size: "1 package (1000 g)", "2 cup (160 g)". */
export function servingWithSize(
  amount: number,
  option: { label: string; base_amount: number; named: boolean },
  baseUnit: string,
): string {
  const text = servingText(amount, option.label);
  return option.named && option.label !== baseUnit
    ? `${text} (${servingText(amount * option.base_amount, baseUnit)})`
    : text;
}

/** "200 g"; nothing for a quick add, or when the unit isn't known because the food isn't here. */
export const entryAmount = (e: Pick<DiaryEntry, 'amount' | 'unit'>): string | null =>
  e.amount === null || !e.unit ? null : servingText(e.amount, e.unit);

/** How much of a nutrient, macros too: "7.9 g", "1,235 mg", "0.03 mg". A small one is never "0". */
export function nutrientText(v: number, unit: string): string {
  const decimals = v >= 10 ? (unit === 'g' ? 1 : 0) : v >= 1 ? 1 : 2;
  return `${formatNumber(v, enough(v, decimals))} ${unit}`;
}
export const formatGrams = (g: number) => nutrientText(g, 'g');

// ── times ──

/** Whether the phone's clock goes to 24. Asked each time: it can change while the app is open. */
export const uses24Hours = (): boolean =>
  /13/.test(new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(new Date(2026, 0, 1, 13)));

/** An hour of the day: "7 AM", or "07:00". */
export const hourLabel = (hour: number, h24 = uses24Hours()): string =>
  h24 ? `${String(hour).padStart(2, '0')}:00` : `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;

/** An entry's `HH:mm` under its hour, which has the AM or PM: "8:10", or "08:10". */
export function minuteLabel(time: string, h24 = uses24Hours()): string {
  return h24 ? time : `${Number(time.slice(0, 2)) % 12 || 12}${time.slice(2)}`;
}

/** `HH:mm` on its own: "8:10 AM", or "08:10". */
export const timeLabel = (time: string, h24 = uses24Hours()): string =>
  h24 ? time : `${minuteLabel(time, false)} ${Number(time.slice(0, 2)) < 12 ? 'AM' : 'PM'}`;
export const formatTime = (time: string): string => timeLabel(time);

/** "7 AM – 10 PM", for the rows that open Diary Hours. */
export const diaryHoursText = ({ from, to }: DiaryHours, h24 = uses24Hours()): string =>
  `${hourLabel(from, h24)} – ${hourLabel(Math.min(to, 23), h24)}`;

// ── dates ──

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 1 is Monday, 7 is Sunday. */
export const weekdayName = (n: number): string => WEEKDAYS[n - 1] ?? '';

const monthDay = (date: string) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${Number(date.slice(8, 10))}`;

/** "Dec 22, 2026", where the year always matters. */
export const fullDate = (date: string): string => `${monthDay(date)}, ${date.slice(0, 4)}`;

/** "Tue, Dec 22", with the year when it isn't this one's. */
export function dateLabel(date: string, today = localDate(new Date())): string {
  const weekday = weekdayName(engine.weekdayOf(engine.toDay(date))).slice(0, 3);
  return `${weekday}, ${date.slice(0, 4) === today.slice(0, 4) ? monthDay(date) : fullDate(date)}`;
}
export const formatDay = dateLabel;

/** The Diary's title: "Today", "Yesterday", "Tomorrow", or the date. */
export function dayTitle(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  if (date === addDays(today, 1)) return 'Tomorrow';
  return dateLabel(date, today);
}

/** A moment by this phone's clock: "Dec 21, 3:05 PM". */
export const dayAndTime = (at: Date): string => `${monthDay(localDate(at))}, ${timeLabel(localTime(at))}`;

// ── macros ──

/** The macros of a food or a day, in the order they're always shown. */
export const MACROS = [
  { key: 'protein_g', title: 'Protein', color: 'protein' },
  { key: 'carb_g', title: 'Carbs', color: 'carbs' },
  { key: 'fat_g', title: 'Fat', color: 'fat' },
] as const satisfies readonly { key: keyof Macros; title: string; color: string }[];
