import type { history } from '@macrotracker/shared';
import { count, list } from '../move/words';
import { fullDate } from '../ui/format';

/* What Import History says. */

export const SOURCE_NAME: Record<history.History['source'], string> = {
  macrofactor: 'MacroFactor',
  myfitnesspal: 'MyFitnessPal',
};

/** "7 logged days and 2 weigh-ins"; empty when there are neither. */
export const amounts = (days: number, weights: number): string =>
  list([
    ...(days > 0 ? [count(days, 'logged day', 'logged days')] : []),
    ...(weights > 0 ? [count(weights, 'weigh-in', 'weigh-ins')] : []),
  ]);

/** "Jan 1, 2026 – Jan 8, 2026", from the first day or weigh-in to the last; null without any. */
export function datesText({ days, weights }: history.HistoryPlan): string | null {
  const dates = [...days, ...weights].map((d) => d.date).sort();
  const [first, last] = [dates[0], dates.at(-1)];
  if (first === undefined || last === undefined) return null;
  return first === last ? fullDate(first) : `${fullDate(first)} – ${fullDate(last)}`;
}

/** What in the file isn't added, and why. */
export function skippedText({ skippedDays, skippedWeights, leftOut }: history.HistoryPlan): string {
  const skipped = skippedDays + skippedWeights;
  const out: string[] = [];
  if (skipped > 0) {
    out.push(
      `${amounts(skippedDays, skippedWeights)} ${
        skipped === 1 ? 'is already here, and stays as it is' : 'are already here, and stay as they are'
      }.`,
    );
  }
  if (leftOut > 0) {
    out.push(
      `${count(leftOut, 'other', 'others')} can’t be added: the date doesn’t exist or is after today, or a number can’t be read.`,
    );
  }
  return out.join(' ');
}
