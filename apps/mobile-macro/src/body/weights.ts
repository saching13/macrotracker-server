import type { GroupedSection, TimePoint } from '@macrotracker/native-ui';
import { addDays, type engine, type plan } from '@macrotracker/shared';

/* What the Body tab shows of the weigh-ins and the trend, without a screen. */

const MONTHS = [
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

/** Weigh-ins or measurements under their months ("December", "December 2025"), in the order they come. */
export function byMonth<T extends { local_date: string } | { date: string }>(
  rows: readonly T[],
  today: string,
): GroupedSection<T>[] {
  const months = new Map<string, T[]>();
  for (const row of rows) {
    const key = ('date' in row ? row.date : row.local_date).slice(0, 7);
    const month = months.get(key);
    if (month) month.push(row);
    else months.set(key, [row]);
  }
  return [...months].map(([key, data]) => {
    const year = key.slice(0, 4);
    const name = MONTHS[Number(key.slice(5)) - 1] ?? key;
    return { key, title: year === today.slice(0, 4) ? name : `${name} ${year}`, data };
  });
}

/** The days up to today: the trend on each, and the average weigh-in on those that have one. */
export function trendChart(
  replay: engine.EngineReplay | null,
  today: string,
  days = 30,
): { line: TimePoint[]; dots: TimePoint[] } {
  const before = addDays(today, -days);
  const shown = (replay?.days ?? []).filter((d) => d.date > before && d.date <= today);
  return {
    line: shown.map((d) => ({ date: d.date, value: d.trendKg })),
    dots: shown.flatMap((d) => (d.scaleKg === null ? [] : [{ date: d.date, value: d.scaleKg }])),
  };
}

/** Read from Apple Health. A weigh-in from an imported file has the same source, but no record there. */
export const fromHealth = (row: plan.WeightRow): boolean =>
  row.source === 'import' && row.health_uuid !== null;
