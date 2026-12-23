import type { ChartBar } from '@macrotracker/native-ui';
import { addDays } from '@macrotracker/shared';
import type { DiaryWeekDay } from '../data/types';
import type { Energy } from '../ui/energy';
import { dateLabel, wholeNumber } from '../ui/format';

/* What the Dashboard's bars and marks show, from what the diary has. */

export type WeekShow = 'kcal' | 'protein_g' | 'carb_g' | 'fat_g';

/** A bar a day against that day's own target; a day without one has no line. */
export function weekBars(week: readonly DiaryWeekDay[], show: WeekShow, energy: Energy): ChartBar[] {
  const number = show === 'kcal' ? energy.format : wholeNumber;
  const unit = show === 'kcal' ? energy.unit : 'g';
  return week.map(({ date, totals, targets }) => {
    const value = totals[show];
    const bar = { key: date, label: dateLabel(date), value };
    if (!targets) return { ...bar, text: `${number(value)} ${unit}` };
    const target = targets[show];
    return { ...bar, target, text: `${number(value)} of ${number(target)} ${unit}` };
  });
}

export interface DayMarks {
  date: string;
  food: boolean;
  weight: boolean;
}

/** The seven days ending today, oldest first: which have food logged, and which a weigh-in. */
export const lastSeven = (
  today: string,
  logged: ReadonlySet<string>,
  weighed: ReadonlySet<string>,
): DayMarks[] =>
  Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, food: logged.has(date), weight: weighed.has(date) };
  });
