import { insights, type Macros } from '@macrotracker/shared';
import { sum } from 'drizzle-orm';
import { log_entries, targets } from '../db/schema';
import { metaText } from './body';
import type { MacroData } from './macro-data';
import { isSynced, PLAN_TABLES, planView } from './plan';

/* What Insights draws, from the estimate, the diary and the targets. */

export const INSIGHTS_TABLES = PLAN_TABLES;

export const insightsRange = (data: MacroData): insights.Range =>
  insights.readRange(metaText(data, 'insights_range'));

/** Macros logged by date. */
const macrosByDate = (data: MacroData): Readonly<Record<string, Macros>> =>
  data.cached('macros-by-date', ['log_entries'], () =>
    Object.fromEntries(
      data.db
        .select({
          date: log_entries.local_date,
          kcal: sum(log_entries.kcal).mapWith(Number),
          protein_g: sum(log_entries.protein_g).mapWith(Number),
          carb_g: sum(log_entries.carb_g).mapWith(Number),
          fat_g: sum(log_entries.fat_g).mapWith(Number),
        })
        .from(log_entries)
        .groupBy(log_entries.local_date)
        .all()
        .map(({ date, ...macros }) => [date, macros]),
    ),
  );

/** Null before the first full sync, as half an account gives wrong numbers. */
export function insightsView(data: MacroData, today: string): insights.InsightsData | null {
  if (!isSynced(data)) return null;
  const range = insightsRange(data);
  return data.cached(`insights:${today}:${range}`, INSIGHTS_TABLES, () =>
    insights.build({
      range,
      today,
      days: planView(data, today).replay?.days ?? [],
      intake: macrosByDate(data),
      targets: data.db.select().from(targets).all(),
    }),
  );
}
