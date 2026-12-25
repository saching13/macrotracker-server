import type { Choice } from '@macrotracker/native-ui';
import { engine, plan } from '@macrotracker/shared';
import { formatNumber, fullDate, weekdayName } from '../ui/format';
import type { WeightUnit } from '../ui/weight';
import type { Option } from './options';

/* What goals, programs and their choices are called, the same on every screen. */

// ── choices, in the order they're offered ──

export const STYLES: readonly Option<engine.ProgramStyle>[] = [
  {
    value: 'coached',
    title: 'Coached',
    detail: 'We work out your calories and macros from your goal and choices.',
  },
  {
    value: 'collaborative',
    title: 'Collaborative',
    detail: 'You shape each day; we keep the week’s calories on track with your goal.',
  },
  { value: 'manual', title: 'Manual', detail: 'You enter every number. Check-ins don’t change them.' },
];

export const DIETS: readonly Option<Exclude<engine.MacroStyle, 'custom'>>[] = [
  { value: 'balanced', title: 'Balanced', detail: 'Carbs and fat in equal parts' },
  { value: 'highCarb', title: 'Low-Fat', detail: 'Less fat, more carbs' },
  { value: 'lowCarb', title: 'Low-Carb', detail: 'Fewer carbs, more fat' },
  { value: 'keto', title: 'Keto', detail: 'Very few carbs, mostly fat' },
];

/** For the diet with one's own split. */
export const CUSTOM_DETAIL = 'You choose the shares of protein, carbs and fat';

export const PROTEINS: readonly Option<engine.ProteinLevel>[] = [
  { value: 'low', title: 'Low' },
  { value: 'moderate', title: 'Moderate' },
  { value: 'high', title: 'High' },
  { value: 'veryHigh', title: 'Extra High' },
];

/** None is only for a program that already has it. */
export const FLOORS: readonly Option<engine.CalorieFloor>[] = [
  { value: 'standard', title: 'Standard' },
  { value: 'low', title: 'Low' },
  { value: 'none', title: 'None' },
];

export const TRAININGS: readonly Option<engine.Training>[] = [
  { value: 'none', title: 'None or Light Activity' },
  { value: 'lifting', title: 'Lifting' },
  { value: 'cardio', title: 'Cardio' },
  { value: 'both', title: 'Cardio and Lifting' },
];

/** For a `PickerRow`; 0 is Monday, as `targets_update_dow` is stored. */
export const CHECK_IN_DAYS: readonly Choice<string>[] = Array.from({ length: 7 }, (_, i) => ({
  value: String(i),
  label: weekdayName(i + 1),
}));

// ── a goal ──

/** "Lose to 72.0 kg", "Gain Weight", "Maintain at 80.0 kg". */
export function goalTitle(goal: plan.GoalRow, trendKg: number | null, w: WeightUnit): string {
  const target = goal.target_weight_kg;
  switch (goal.goal_type) {
    case 'lose':
      return target === null ? 'Lose Weight' : `Lose to ${w.format(target)}`;
    case 'gain':
      return target === null ? 'Gain Weight' : `Gain to ${w.format(target)}`;
    default:
      if (target !== null) return `Maintain at ${w.format(target)}`;
      return trendKg === null ? 'Maintain Weight' : `Maintain around ${w.format(trendKg)}`;
  }
}

const DIRECTIONS: Record<number, string> = {
  [-1]: 'losing slowly for now',
  0: 'in range',
  1: 'gaining slowly for now',
};

/** Under the title: how far along it is, the range to stay in, or the rate. Null when there's nothing to say. */
export function goalDetail(
  goal: plan.GoalRow,
  trendKg: number | null,
  today: string,
  w: WeightUnit,
): string | null {
  const target = goal.target_weight_kg;
  if (goal.goal_type !== 'lose' && goal.goal_type !== 'gain') {
    if (target === null) return null;
    const { low, high } = engine.maintenanceRange(target);
    const range = `Between ${w.number(low)} and ${w.format(high)}`;
    return trendKg === null
      ? range
      : `${range} · ${DIRECTIONS[engine.maintenanceDirection(trendKg, target)]}`;
  }
  const progress = trendKg === null ? null : plan.goalProgress(goal, trendKg, today);
  if (progress?.reached) return 'You’ve reached your target. Set a new goal when you’re ready.';
  if (progress) {
    const left = `${w.format(progress.leftKg)} to go`;
    return progress.finish === null ? left : `${left} · about ${fullDate(progress.finish)}`;
  }
  if (!(goal.rate_value > 0)) return null;
  // Without a weight, a share of it can't be told in kg.
  return trendKg === null && goal.rate_unit === 'pct_per_week'
    ? `${formatNumber(goal.rate_value, 2)}% of your weight a week`
    : w.perWeek(plan.weeklyKg(goal, trendKg ?? 0));
}

// ── a program ──

const titleOf = <T extends string>(options: readonly Option<T>[], value: T) =>
  options.find((o) => o.value === value)?.title;

/** "Coached · Low-Carb". A manual program has no diet: every number is entered. */
export function programTitle(program: plan.ProgramRow): string {
  const { style, diet } = plan.choicesOf(program);
  const name = titleOf(STYLES, style)!;
  if (style === 'manual') return name;
  return `${name} · ${diet === 'custom' ? 'Custom' : titleOf(DIETS, diet)!}`;
}
