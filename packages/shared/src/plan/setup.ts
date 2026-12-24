import * as engine from '../engine/index.js';
import type * as units from '../units.js';
import { newGoal, onlyActiveGoal } from './goals.js';
import {
  type At,
  type GoalType,
  issueTargets,
  merged,
  onlyActiveProgram,
  type PlanChange,
  type PlanRows,
  type ProfileRow,
  type WeightRow,
} from './rows.js';

/** The answers so far. */
export interface SetupDraft {
  unitMass: units.UnitMass;
  unitEnergy: units.UnitEnergy;
  sex: 'male' | 'female' | 'other';
  birthDate: string | null;
  heightCm: number | null;
  activity: 'sedentary' | 'lightly_active' | 'moderately_active' | 'very_active';
  weightKg: number | null;
  goal: GoalType;
  rateKg: number;
  diet: 'balanced' | 'high_protein' | 'keto' | 'custom';
  /** Percent of calories; carbs are the rest. */
  split: { protein: number; fat: number };
}

export type SetupStep =
  | 'welcome'
  | 'units'
  | 'sex'
  | 'birth-date'
  | 'height'
  | 'weight'
  | 'activity'
  | 'goal'
  | 'pace'
  | 'diet'
  | 'split';

export const SETUP_RATES_KG = [0.25, 0.5, 0.75, 1];
export const HEIGHT_CM = { min: 120, max: 230 };
export const AGE_YEARS = { min: 13, max: 100 };
/** What a weigh-in may be. */
export const WEIGHT_KG = { min: 20, max: 500 };
const PROTEIN_PCT = { min: 10, max: 50 };
const FAT_PCT = { min: 15, max: 70 };

/** The region of a locale such as `en-US`, `en_US` or `en-Latn-US`. */
function regionOf(locale: string): string | undefined {
  const [, ...tags] = locale.split(/[-_]/);
  const extension = tags.findIndex((t) => t.length === 1);
  return tags
    .slice(0, extension < 0 ? undefined : extension)
    .find((t) => /^[a-z]{2}$/i.test(t))
    ?.toUpperCase();
}

/** Pounds where they're the everyday unit. */
export const newDraft = (locale: string): SetupDraft => ({
  unitMass: ['US', 'LR', 'MM'].includes(regionOf(locale) ?? '') ? 'lb' : 'kg',
  unitEnergy: 'kcal',
  sex: 'male',
  birthDate: null,
  heightCm: null,
  activity: 'lightly_active',
  weightKg: null,
  goal: 'lose',
  rateKg: 0.5,
  diet: 'balanced',
  split: { protein: 30, fat: 30 },
});

export const setupSteps = (d: SetupDraft, hasWeighIn: boolean): SetupStep[] => [
  'welcome',
  'units',
  'sex',
  'birth-date',
  'height',
  ...(hasWeighIn ? [] : (['weight'] as const)),
  'activity',
  'goal',
  ...(d.goal === 'maintain' ? [] : (['pace'] as const)),
  'diet',
  ...(d.diet === 'custom' ? (['split'] as const) : []),
];

const within = (value: number | null, { min, max }: { min: number; max: number }) =>
  value !== null && value >= min && value <= max;

function ageAllowed(birthDate: string | null, today: string): boolean {
  if (birthDate === null || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return false;
  // Feb 30 rolls over to March.
  const day = engine.toDay(birthDate);
  if (Number.isNaN(day) || engine.fromDay(day) !== birthDate) return false;
  // Dates as text; someone born on Feb 29 has their birthday on March 1.
  const birthday = (years: number) =>
    `${String(Number(birthDate.slice(0, 4)) + years).padStart(4, '0')}${birthDate.slice(4)}`;
  return birthday(AGE_YEARS.min) <= today && birthday(AGE_YEARS.max + 1) > today;
}

export function setupReady(step: SetupStep, d: SetupDraft, today: string): boolean {
  switch (step) {
    case 'birth-date':
      return ageAllowed(d.birthDate, today);
    case 'height':
      return within(d.heightCm, HEIGHT_CM);
    case 'weight':
      return within(d.weightKg, WEIGHT_KG);
    default:
      return true;
  }
}

/** Over 1% of body weight a week. */
export const aggressive = (d: SetupDraft): boolean =>
  d.goal !== 'maintain' && d.weightKg !== null && d.rateKg / d.weightKg > 0.01;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A changed split. When the two leave less than nothing for carbs, the other one gives way. */
export function withSplit(d: SetupDraft, change: { protein?: number; fat?: number }): SetupDraft {
  let { protein, fat } = d.split;
  if (change.protein !== undefined) {
    protein = clamp(Math.round(change.protein), PROTEIN_PCT.min, PROTEIN_PCT.max);
    fat = clamp(fat, FAT_PCT.min, 100 - protein);
  }
  if (change.fat !== undefined) {
    fat = clamp(Math.round(change.fat), FAT_PCT.min, FAT_PCT.max);
    protein = clamp(protein, PROTEIN_PCT.min, 100 - fat);
  }
  return { ...d, split: { protein, fat } };
}

/** Everything a new account starts with. */
export function setUp(
  rows: PlanRows,
  d: SetupDraft,
  ids: { goal: string; program: string; weight: string },
  at: At,
): PlanChange & { profile: ProfileRow; weights: WeightRow[] } {
  if (rows.profile !== null) throw new Error('This account is already set up.');
  const lastWeighIn = Object.keys(rows.weights).sort().at(-1);
  const startKg = lastWeighIn === undefined ? d.weightKg : rows.weights[lastWeighIn]!;
  if (
    d.birthDate === null ||
    d.heightCm === null ||
    startKg === null ||
    !setupSteps(d, lastWeighIn !== undefined).every((step) => setupReady(step, d, at.today))
  )
    throw new Error('Some answers are missing.');

  const profile: ProfileRow = {
    id: 'me',
    sex: d.sex,
    birth_date: d.birthDate,
    height_cm: d.heightCm,
    activity_seed: d.activity,
    unit_mass: d.unitMass,
    unit_energy: d.unitEnergy,
    created_at: at.now,
  };
  const weights: WeightRow[] =
    lastWeighIn === undefined
      ? [
          {
            id: ids.weight,
            local_date: at.today,
            weight_kg: startKg,
            source: 'manual',
            health_uuid: null,
            created_at: at.now,
          },
        ]
      : [];
  const goal = newGoal({ type: d.goal, targetKg: null, rateKg: d.rateKg }, ids.goal, startKg, at);
  const goals = onlyActiveGoal(rows.goals, goal, at.now);
  const custom = d.diet === 'custom';
  const programs = onlyActiveProgram(rows.programs, {
    id: ids.program,
    goal_type: goal.goal_type,
    rate_value: goal.rate_value,
    rate_unit: goal.rate_unit,
    diet_style: d.diet,
    protein_policy: 'g_per_kg_bodyweight',
    custom_protein_pct: custom ? d.split.protein : null,
    custom_carb_pct: custom ? 100 - d.split.protein - d.split.fat : null,
    custom_fat_pct: custom ? d.split.fat : null,
    program_style: 'coached',
    macro_style: d.diet === 'high_protein' ? 'balanced' : d.diet,
    protein_level: d.diet === 'high_protein' ? 'high' : 'moderate',
    day_plan: null,
    calorie_floor: 'standard',
    training: 'none',
    goal_id: goal.id,
    started_at: at.now,
    active: 1,
  });
  const after: PlanRows = {
    ...rows,
    profile,
    goals: merged(rows.goals, goals),
    programs: merged(rows.programs, programs),
    weights: lastWeighIn === undefined ? { [at.today]: startKg } : rows.weights,
  };
  return { profile, weights, goals, programs, targets: issueTargets(after, at, 'initial') };
}
