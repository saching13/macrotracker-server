import type { DiaryDay } from '../data/types';
import { units } from '@macrotracker/shared';
import { MACROS, wholeNumber } from '../ui/format';

/** A whole number in the account's unit, so that figures shown together add up. */
const energy = (kcal: number, unit: string): number => Math.round(units.kcalToDisplay(kcal, unit));

export type CaloriesShown = 'left' | 'eaten';

export interface CaloriesFigure {
  number: string;
  /** What the number is: "kcal left". */
  words: string;
  /** The rest of the sum: "1,047 of 2,350". Null without targets. */
  detail: string | null;
  /** Eaten ÷ target, 0 to 1; null without targets. */
  share: number | null;
}

/** The day's calories in words. Rounded before subtracting, so eaten and left always add up to the target. */
export function caloriesFigure(
  { totals, targets }: Pick<DiaryDay, 'totals' | 'targets'>,
  show: CaloriesShown,
  unit: string,
): CaloriesFigure {
  const label = units.energyLabel(unit);
  const eaten = energy(totals.kcal, unit);
  if (!targets) return { number: wholeNumber(eaten), words: `${label} eaten`, detail: null, share: null };
  const target = energy(targets.kcal, unit);
  const left = target - eaten;
  const share = shareOf(eaten, target);
  const over = left < 0 ? 'over' : 'left';
  return show === 'left'
    ? {
        number: wholeNumber(Math.abs(left)),
        words: `${label} ${over}`,
        detail: `${wholeNumber(eaten)} of ${wholeNumber(target)}`,
        share,
      }
    : {
        number: wholeNumber(eaten),
        words: `${label} eaten`,
        detail: `${wholeNumber(Math.abs(left))} ${over}`,
        share,
      };
}

/** How much of a bar or ring is filled. */
export const shareOf = (eaten: number, target: number): number =>
  target > 0 ? Math.min(1, Math.max(0, eaten / target)) : eaten > 0 ? 1 : 0;

/** The day's macros in whole grams: "80 / 150 g", or "80 g" without targets. */
export const macroFigures = ({ totals, targets }: Pick<DiaryDay, 'totals' | 'targets'>) =>
  MACROS.map(({ key, title, color }) => {
    const eaten = wholeNumber(totals[key]);
    const target = targets ? wholeNumber(targets[key]) : null;
    return {
      key,
      title,
      color,
      text: target === null ? `${eaten} g` : `${eaten} / ${target} g`,
      /** For screen readers. */
      label: `${title}: ${eaten}${target === null ? '' : ` of ${target}`} g`,
      share: targets ? shareOf(totals[key], targets[key]) : null,
    };
  });
