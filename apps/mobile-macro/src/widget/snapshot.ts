import { addDays } from '@macrotracker/shared';
import { DAY_TABLES, diaryDay } from '../data/diary';
import type { LocalTable, MacroData } from '../data/macro-data';
import { isSynced } from '../data/plan';
import { user_profile } from '../db/schema';
import { type WidgetDay, widgetDay } from './figures';

/**
 * What the widget shows, by date. The widget picks the day by the phone's
 * clock, so it's right after midnight without the app. On a day that isn't
 * here, it asks to open the app.
 */
export interface WidgetSnapshot {
  days: Record<string, WidgetDay>;
}

/** How long the widget goes on without the app being opened. */
export const DAYS_AHEAD = 14;

export const WIDGET_TABLES: readonly LocalTable[] = [...DAY_TABLES, 'user_profile', 'sync_state'];

/** Null before the first full sync: half an account gives wrong numbers. */
export function widgetSnapshot(data: MacroData, today: string): WidgetSnapshot | null {
  if (!isSynced(data)) return null;
  const unit = data.db.select().from(user_profile).get()?.unit_energy ?? 'kcal';
  // From yesterday, which it is again for someone who flies west.
  const dates = Array.from({ length: DAYS_AHEAD + 2 }, (_, i) => addDays(today, i - 1));
  return { days: Object.fromEntries(dates.map((d) => [d, widgetDay(diaryDay(data, d), unit)])) };
}
