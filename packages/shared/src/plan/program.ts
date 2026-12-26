import * as engine from '../engine/index.js';
import {
  type At,
  currentPlan,
  engineProgram,
  issueTargets,
  merged,
  onlyActiveProgram,
  type PlanChange,
  type PlanRows,
  programOf,
  type ProgramRow,
  replayRows,
} from './rows.js';

/** Percent of calories; carbs are the rest. */
export interface Split {
  protein: number;
  fat: number;
}

export interface ProgramChoices {
  style: engine.ProgramStyle;
  /** `custom` only counts for a coached program that has a split. */
  diet: engine.MacroStyle;
  /** Only used by a custom diet, but kept while another one is looked at. */
  split: Split | null;
  protein: engine.ProteinLevel;
  floor: engine.CalorieFloor;
  training: engine.Training;
  /** Coached: weekdays (0 is Monday) that get more; null spreads evenly. */
  extraDays: readonly number[] | null;
  /** Collaborative and manual: seven days; null when none was changed. */
  days: readonly engine.DayPlan[] | null;
}

export type ProgramStep =
  'style' | 'diet' | 'split' | 'floor' | 'training' | 'extra-days' | 'protein' | 'days';

/** What a coached program's extra days get, next to the others. */
export const EXTRA_DAY_SHARE = 1.2;
/** Collaborative: a day's calories next to an average day's. */
export const DAY_SHARE = { min: 0.6, max: 1.5, step: 0.05 };
/** Collaborative: the carbs' share of the calories that aren't protein. */
export const CARB_SHARE = { min: 0.05, max: 0.95, step: 0.05 };
/** The most a manual day takes. */
export const FIXED_MAX = { kcal: 10_000, grams: 1_000 };

/** What a custom split starts with. */
export const FIRST_SPLIT: Split = { protein: 30, fat: 30 };
/** What the split's sliders offer. */
export const PROTEIN_PCT = { min: 10, max: 50, step: 5 };
export const FAT_PCT = { min: 15, max: 70, step: 5 };

const DIET_CODES: Record<engine.MacroStyle, string> = {
  balanced: 'balanced',
  highCarb: 'high_carb',
  lowCarb: 'low_carb',
  keto: 'keto',
  custom: 'custom',
};
const PROTEIN_CODES: Record<engine.ProteinLevel, string> = {
  low: 'low',
  moderate: 'moderate',
  high: 'high',
  veryHigh: 'very_high',
};

const weekOf = (share: (weekday: number) => number): engine.DayPlan[] =>
  Array.from({ length: 7 }, (_, i) => ({ calorieShare: share(i), carbShare: 0.5, fixed: null }));

/** The split a program uses; null when it uses none, or one that doesn't add up to 100. */
export function customSplit(
  program: ProgramRow | null,
): { protein: number; carbs: number; fat: number } | null {
  if (program === null) return null;
  const p = programOf(program);
  if (engine.effectiveMacroStyle(p) !== 'custom' || !engine.hasCustomSplit(p)) return null;
  return { protein: p.customProteinPct!, carbs: p.customCarbPct!, fat: p.customFatPct! };
}

/** A program's choices, to start editing from; without one, a new program's. */
export function choicesOf(program: ProgramRow | null): ProgramChoices {
  if (program === null) {
    return {
      style: 'coached',
      diet: 'balanced',
      split: null,
      protein: 'moderate',
      floor: 'standard',
      training: 'none',
      extraDays: null,
      days: null,
    };
  }
  const p = programOf(program);
  const coached = p.style === 'coached';
  const diet = engine.effectiveMacroStyle(p);
  const split = coached ? customSplit(program) : null;
  const extra = (p.dayPlans ?? []).flatMap((d, i) => (d.calorieShare > 1 ? i : []));
  return {
    style: p.style,
    diet: diet === 'custom' && !split ? 'balanced' : diet,
    split: split && { protein: split.protein, fat: split.fat },
    protein: p.proteinLevel,
    floor: p.calorieFloor,
    training: p.training,
    extraDays: coached && extra.length > 0 ? extra : null,
    days: coached ? null : p.dayPlans,
  };
}

/** The questions, in order. Editing doesn't ask the style: another one is a new program. */
export function programSteps(
  { style, diet }: Pick<ProgramChoices, 'style' | 'diet'>,
  editing: boolean,
): ProgramStep[] {
  const steps: Record<engine.ProgramStyle, ProgramStep[]> = {
    coached: [
      'diet',
      ...(diet === 'custom' ? (['split'] as const) : []),
      'floor',
      'training',
      'extra-days',
      // A split of one's own sets the protein.
      ...(diet === 'custom' ? [] : (['protein'] as const)),
    ],
    collaborative: ['diet', 'training', 'protein', 'days'],
    manual: ['days'],
  };
  return editing ? steps[style] : ['style', ...steps[style]];
}

export function stepReady(step: ProgramStep, c: ProgramChoices): boolean {
  if (step === 'split') return c.split !== null;
  if (step === 'extra-days') return c.extraDays === null || c.extraDays.length > 0;
  if (step === 'days' && c.style === 'manual')
    return c.days?.length === 7 && c.days.every((d) => d.fixed !== null);
  return true;
}

/** Another diet. A collaborative program's changed days have their own carbs and would hide it, so they go. */
export function withDiet(c: ProgramChoices, diet: engine.MacroStyle): ProgramChoices {
  const clear = c.style === 'collaborative' && diet !== c.diet;
  const split = diet === 'custom' ? (c.split ?? FIRST_SPLIT) : c.split;
  return { ...c, diet, split, days: clear ? null : c.days };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A changed split. When the two leave less than nothing for carbs, the other one gives way. */
export function withSplit<T extends { split: Split }>(d: T, change: Partial<Split>): T {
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

/** Not rounded. */
export const dailyProteinG = (
  level: engine.ProteinLevel,
  training: engine.Training,
  trendKg: number,
): number =>
  Math.max(
    engine.PROTEIN_LEVEL_G_PER_KG[level] + engine.TRAINING_PROTEIN_ADJUST_G_PER_KG[training],
    engine.MIN_PROTEIN_G_PER_KG,
  ) * trendKg;

/** The carbs' share of the calories that aren't protein, 0–1. */
export function carbShareOf(t: Pick<engine.EngineTargets, 'kcal' | 'proteinG' | 'carbG'>): number {
  const rest = t.kcal - t.proteinG * 4;
  return rest > 0 ? Math.min(1, Math.max(0, (t.carbG * 4) / rest)) : 0;
}

/** Whether any of a collaborative program's days was changed. Programs from the Flutter app always store seven. */
export const hasShapedDays = (c: ProgramChoices): boolean =>
  c.style === 'collaborative' && (c.days ?? []).some((d) => d.calorieShare !== 1 || d.carbShare !== 0.5);

/** A collaborative program without changed days stores none, so that it follows its diet (the Flutter app ignores it). */
function dayPlans(c: ProgramChoices): readonly engine.DayPlan[] | null {
  if (c.style === 'coached')
    return c.extraDays?.length ? weekOf((i) => (c.extraDays!.includes(i) ? EXTRA_DAY_SHARE : 1)) : null;
  return c.days;
}

function programColumns(c: ProgramChoices) {
  const split = c.style === 'coached' && c.diet === 'custom' ? c.split : null;
  const days = dayPlans(c);
  return {
    program_style: c.style,
    macro_style: c.diet === 'custom' && split === null ? 'balanced' : DIET_CODES[c.diet],
    protein_level: PROTEIN_CODES[c.protein],
    calorie_floor: c.floor,
    training: c.training,
    day_plan: days && engine.encodeDayPlans(days),
    custom_protein_pct: split?.protein ?? null,
    custom_carb_pct: split && 100 - split.protein - split.fat,
    custom_fat_pct: split?.fat ?? null,
    // The Flutter app's Your Plan goes by this one.
    ...(split && { diet_style: 'custom' }),
  };
}

/** A new program with these choices, for the active program's goal or else the active goal. */
function newProgram(rows: PlanRows, c: ProgramChoices, id: string, now: string): ProgramRow | null {
  const { goal, program: from } = currentPlan(rows);
  const base =
    from ??
    (goal && {
      goal_type: goal.goal_type,
      rate_value: goal.rate_value,
      rate_unit: goal.rate_unit,
      goal_id: goal.id,
      diet_style: 'balanced',
      protein_policy: 'g_per_kg_bodyweight',
    });
  return base && { ...base, ...programColumns(c), id, started_at: now, active: 1 };
}

/** The week these choices would give. Writes nothing; null when there's nothing to go on. */
export function draftWeek(rows: PlanRows, choices: ProgramChoices, today: string): engine.WeekPlan | null {
  const replay = replayRows(rows, today);
  const program = newProgram(rows, choices, 'draft', today);
  return replay && program && engine.computeWeekPlan(replay.state, engineProgram(rows, program));
}

function applyProgram(rows: PlanRows, program: ProgramRow, at: At): PlanChange {
  const programs = onlyActiveProgram(rows.programs, program);
  const after = { ...rows, programs: merged(rows.programs, programs) };
  return { goals: [], programs, targets: issueTargets(after, at, 'program_change') };
}

export function startProgram(
  rows: PlanRows,
  choices: ProgramChoices,
  ids: { program: string },
  at: At,
): PlanChange {
  const program = newProgram(rows, choices, ids.program, at.now);
  if (program === null) throw new Error('Set a goal first.');
  return applyProgram(rows, program, at);
}

/** Changes the active program where it is: the same goal and start. */
export function editProgram(rows: PlanRows, choices: ProgramChoices, at: At): PlanChange {
  const { program } = currentPlan(rows);
  if (program === null) throw new Error('Set a program first.');
  return applyProgram(rows, { ...program, ...programColumns(choices) }, at);
}
