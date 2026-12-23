import * as engine from '../engine/index.js';
import {
  activeGoal,
  activeProgram,
  type At,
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

export interface ProgramChoices {
  style: engine.ProgramStyle;
  /** `custom` only counts for a coached program that has a split. */
  diet: engine.MacroStyle;
  protein: engine.ProteinLevel;
  floor: engine.CalorieFloor;
  training: engine.Training;
  /** Coached: weekdays (0 is Monday) that get more; null spreads evenly. */
  extraDays: readonly number[] | null;
  /** Collaborative and manual: seven days; null when none was changed. */
  days: readonly engine.DayPlan[] | null;
}

export type ProgramStep = 'style' | 'diet' | 'floor' | 'training' | 'extra-days' | 'protein' | 'days';

/** What a coached program's extra days get, next to the others. */
export const EXTRA_DAY_SHARE = 1.2;
/** Collaborative: a day's calories next to an average day's. */
export const DAY_SHARE = { min: 0.6, max: 1.5, step: 0.05 };
/** Collaborative: the carbs' share of the calories that aren't protein. */
export const CARB_SHARE = { min: 0.05, max: 0.95, step: 0.05 };
/** The most a manual day takes. */
export const FIXED_MAX = { kcal: 10_000, grams: 1_000 };

/**
 * Whether a collaborative program whose days weren't changed follows its diet.
 * The Flutter app ignores the diet there, and both apps share the targets, so
 * this stays off until the owner has said yes.
 */
export const DIET_SETS_COLLABORATIVE_CARBS: boolean = false;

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
  const extra = (p.dayPlans ?? []).flatMap((d, i) => (d.calorieShare > 1 ? i : []));
  return {
    style: p.style,
    diet: diet === 'custom' && !(coached && customSplit(program)) ? 'balanced' : diet,
    protein: p.proteinLevel,
    floor: p.calorieFloor,
    training: p.training,
    extraDays: coached && extra.length > 0 ? extra : null,
    days: coached ? null : p.dayPlans,
  };
}

/** The questions, in order. Editing doesn't ask the style: another one is a new program. */
export function programSteps(style: engine.ProgramStyle, editing: boolean): ProgramStep[] {
  const steps: Record<engine.ProgramStyle, ProgramStep[]> = {
    coached: ['diet', 'floor', 'training', 'extra-days', 'protein'],
    collaborative: ['diet', 'training', 'protein', 'days'],
    manual: ['days'],
  };
  return editing ? steps[style] : ['style', ...steps[style]];
}

export function stepReady(step: ProgramStep, c: ProgramChoices): boolean {
  if (step === 'extra-days') return c.extraDays === null || c.extraDays.length > 0;
  if (step === 'days' && c.style === 'manual')
    return c.days?.length === 7 && c.days.every((d) => d.fixed !== null);
  return true;
}

/** Another diet. Where it sets the carbs, days that were changed would hide it, so they go. */
export function withDiet(
  c: ProgramChoices,
  diet: engine.MacroStyle,
  dietSetsCarbs = DIET_SETS_COLLABORATIVE_CARBS,
): ProgramChoices {
  const clear = dietSetsCarbs && c.style === 'collaborative' && diet !== c.diet;
  return { ...c, diet, days: clear ? null : c.days };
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

function dayPlans(c: ProgramChoices, dietSetsCarbs: boolean): readonly engine.DayPlan[] | null {
  if (c.style === 'coached')
    return c.extraDays?.length ? weekOf((i) => (c.extraDays!.includes(i) ? EXTRA_DAY_SHARE : 1)) : null;
  if (c.style === 'collaborative' && c.days === null && !dietSetsCarbs) return weekOf(() => 1);
  return c.days;
}

/** The choices as columns. `from` is the program whose split a custom diet keeps. */
function programColumns(c: ProgramChoices, from: ProgramRow | null, dietSetsCarbs: boolean) {
  const split = c.style === 'coached' && c.diet === 'custom' ? customSplit(from) : null;
  const days = dayPlans(c, dietSetsCarbs);
  return {
    program_style: c.style,
    macro_style: c.diet === 'custom' && split === null ? 'balanced' : DIET_CODES[c.diet],
    protein_level: PROTEIN_CODES[c.protein],
    calorie_floor: c.floor,
    training: c.training,
    day_plan: days && engine.encodeDayPlans(days),
    custom_protein_pct: split?.protein ?? null,
    custom_carb_pct: split?.carbs ?? null,
    custom_fat_pct: split?.fat ?? null,
  };
}

/** A new program with these choices, for the active program's goal or else the active goal. */
function newProgram(
  rows: PlanRows,
  c: ProgramChoices,
  id: string,
  now: string,
  dietSetsCarbs: boolean,
): ProgramRow | null {
  const from = activeProgram(rows.programs);
  const goal = activeGoal(rows.goals);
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
  return base && { ...base, ...programColumns(c, from, dietSetsCarbs), id, started_at: now, active: 1 };
}

/** The week these choices would give. Writes nothing; null when there's nothing to go on. */
export function draftWeek(
  rows: PlanRows,
  choices: ProgramChoices,
  today: string,
  dietSetsCarbs = DIET_SETS_COLLABORATIVE_CARBS,
): engine.WeekPlan | null {
  const replay = replayRows(rows, today);
  const program = newProgram(rows, choices, 'draft', today, dietSetsCarbs);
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
  dietSetsCarbs = DIET_SETS_COLLABORATIVE_CARBS,
): PlanChange {
  const program = newProgram(rows, choices, ids.program, at.now, dietSetsCarbs);
  if (program === null) throw new Error('Set a goal first.');
  return applyProgram(rows, program, at);
}

/** Changes the active program where it is: the same goal and start. */
export function editProgram(
  rows: PlanRows,
  choices: ProgramChoices,
  at: At,
  dietSetsCarbs = DIET_SETS_COLLABORATIVE_CARBS,
): PlanChange {
  const program = activeProgram(rows.programs);
  if (program === null) throw new Error('Set a program first.');
  return applyProgram(rows, { ...program, ...programColumns(choices, program, dietSetsCarbs) }, at);
}
