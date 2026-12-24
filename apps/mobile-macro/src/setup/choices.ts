import type { plan } from '@macrotracker/shared';
import type { Option } from '../plan/options';
import { DIETS } from '../plan/words';
import type { WeightUnit } from '../ui/weight';

/* The answers setup offers, in order. Settings › Profile offers the first two as well. */

export const SEXES: readonly Option<plan.SetupDraft['sex']>[] = [
  { value: 'male', title: 'Male' },
  { value: 'female', title: 'Female' },
  { value: 'other', title: 'Other' },
];

export const ACTIVITIES: readonly Option<plan.SetupDraft['activity']>[] = [
  { value: 'sedentary', title: 'Mostly Sitting', detail: 'A desk job and little exercise' },
  { value: 'lightly_active', title: 'Lightly Active', detail: 'Light exercise 1 to 3 days a week' },
  { value: 'moderately_active', title: 'Moderately Active', detail: 'Exercise 3 to 5 days a week' },
  { value: 'very_active', title: 'Very Active', detail: 'Hard exercise most days' },
];

export const MASS_UNITS: readonly Option<plan.SetupDraft['unitMass']>[] = [
  { value: 'kg', title: 'Metric', detail: 'Kilograms and centimeters' },
  { value: 'lb', title: 'US', detail: 'Pounds, feet and inches' },
];

export const ENERGY_UNITS: readonly Option<plan.SetupDraft['unitEnergy']>[] = [
  { value: 'kcal', title: 'Calories', detail: 'kcal' },
  { value: 'kj', title: 'Kilojoules', detail: 'kJ' },
];

export const GOALS: readonly Option<plan.GoalType>[] = [
  { value: 'lose', title: 'Lose Weight' },
  { value: 'maintain', title: 'Maintain Weight' },
  { value: 'gain', title: 'Gain Weight' },
];

/** An option's value is text, so a pace is its `rateKg` written out. */
export const paces = (ratesKg: readonly number[], w: WeightUnit): Option<string>[] =>
  ratesKg.map((kg) => ({ value: String(kg), title: w.perWeek(kg) }));

const diet = (value: 'balanced' | 'keto') => ({ ...DIETS.find((d) => d.value === value)!, value });
export const SETUP_DIETS: readonly Option<plan.SetupDraft['diet']>[] = [
  diet('balanced'),
  { value: 'high_protein', title: 'High Protein', detail: 'More protein, with carbs and fat in equal parts' },
  diet('keto'),
  { value: 'custom', title: 'Custom Split', detail: 'You choose the shares of protein, carbs and fat' },
];
