import type { OffFailure, OffFoundSoFar, OffProduct } from '@macrotracker/shared';
import type { FoodInput } from '../data/types';

/* Open Food Facts' products as this app's foods, and what to say about them. */

/** The license asks for this wherever its data is shown. */
export const OFF_CREDIT = 'From Open Food Facts, under the Open Database License.';

const FAILURES: Record<OffFailure, string> = {
  offline: 'You’re offline, so Open Food Facts can’t be reached.',
  busy: 'Open Food Facts has had too many searches. Try again in a minute.',
  slow: 'Open Food Facts is taking too long to answer.',
  unavailable: 'Open Food Facts isn’t working right now.',
};
export const offFailureText = (why: OffFailure): string => FAILURES[why];

/** Its search gives floats such as 4.80000019. */
const round = (v: number) => Math.round(v * 100) / 100;

/** What's known of a product, with round numbers. Left out or null means unknown, never 0. */
export function offPartInput({ nutrients, servings, ...food }: OffFoundSoFar): Partial<FoodInput> {
  const rounded = Object.fromEntries(
    Object.entries(food).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]),
  ) as Partial<FoodInput>;
  return {
    ...rounded,
    source: 'off',
    ...(nutrients ? { nutrients } : {}),
    ...(servings
      ? {
          servings: servings
            .map((s) => ({ ...s, base_amount: round(s.base_amount) }))
            .filter((s) => s.base_amount > 0),
        }
      : {}),
  };
}

export const offFoodInput = ({ food, nutrients }: OffProduct): FoodInput =>
  offPartInput({ ...food, nutrients }) as FoodInput;
