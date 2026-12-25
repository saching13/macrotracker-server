import { type engine, type Macros, plan, units } from '@macrotracker/shared';
import { readNutrient } from '../foods/numbers';
import type { Energy } from '../ui/energy';
import { fieldText, formatNumber } from '../ui/format';

/* A program's answers while they're being given. */

export type MacroKey = keyof Macros;

/** A manual day: what's stored, and the fields typed over it. */
export interface ManualDay {
  start: engine.DayPlan | null;
  typed: Partial<Record<MacroKey, string>>;
}

export interface ProgramDraft {
  /** `days` are only a collaborative program's; a manual one's are in `manual`. */
  choices: plan.ProgramChoices;
  /** Seven. */
  manual: readonly ManualDay[];
}

const EVEN: engine.DayPlan = { calorieShare: 1, carbShare: 0.5, fixed: null };
const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

export function draftOf(program: plan.ProgramRow | null): ProgramDraft {
  const choices = plan.choicesOf(program);
  const own = choices.style === 'manual' ? choices.days : null;
  return {
    choices: { ...choices, days: choices.style === 'collaborative' ? choices.days : null },
    manual: WEEK.map((i) => ({ start: own?.[i] ?? null, typed: {} })),
  };
}

/**
 * What would be saved. The answers another style asked for stay in the draft,
 * so going back to it finds them: a custom split too, which only a coached
 * program has.
 */
export function choicesIn({ choices, manual }: ProgramDraft, energy: Energy): plan.ProgramChoices {
  if (choices.style === 'coached')
    return { ...choices, split: choices.diet === 'custom' ? choices.split : null, days: null };
  const diet = choices.diet === 'custom' ? 'balanced' : choices.diet;
  const days =
    choices.style === 'collaborative'
      ? choices.days
      : manual.map((d) => ({ ...(d.start ?? EVEN), fixed: readDay(d, energy).targets }));
  return { ...choices, diet, split: null, days, extraDays: null };
}

// ── manual days ──

const KEYS = [
  ['kcal', 'kcal'],
  ['protein_g', 'proteinG'],
  ['carb_g', 'carbG'],
  ['fat_g', 'fatG'],
] as const satisfies readonly (readonly [MacroKey, keyof engine.EngineTargets])[];

/** What the fields start with, in the unit `energy` shows. */
export function startTexts({ start }: ManualDay, energy: Energy): Record<MacroKey, string> {
  const t = start?.fixed;
  if (!t) return { kcal: '', protein_g: '', carb_g: '', fat_g: '' };
  return {
    kcal: fieldText(units.kcalToDisplay(t.kcal, energy.unit === 'kJ' ? 'kj' : 'kcal')),
    protein_g: fieldText(t.proteinG),
    carb_g: fieldText(t.carbG),
    fat_g: fieldText(t.fatG),
  };
}

/** `day` with this typed in a field. Typed back to what it was, it's the stored number again. */
export function withText(day: ManualDay, key: MacroKey, text: string, energy: Energy): ManualDay {
  const { [key]: _, ...rest } = day.typed;
  return { ...day, typed: text === startTexts(day, energy)[key] ? rest : { ...rest, [key]: text } };
}

/** A day's targets, or null and what's wrong with each field. */
export function readDay(
  day: ManualDay,
  energy: Energy,
): { targets: engine.EngineTargets | null; errors: Partial<Record<MacroKey, string>> } {
  const errors: Partial<Record<MacroKey, string>> = {};
  const targets: engine.EngineTargets = { kcal: 0, proteinG: 0, carbG: 0, fatG: 0, effectiveDate: null };
  const { kcal: mostKcal, grams: mostGrams } = plan.FIXED_MAX;
  for (const [key, field] of KEYS) {
    const text = day.typed[key];
    const stored = day.start?.fixed?.[field];
    if (text === undefined && stored !== undefined) {
      // Nobody changed it, so it's without the rounding the field shows.
      targets[field] = stored;
      continue;
    }
    const typed = readNutrient(text ?? '');
    const read = typed?.ok && key === 'kcal' ? energy.parse(text!) : typed;
    if (read === null) errors[key] = 'Enter a number, or 0.';
    else if (!read.ok) errors[key] = read.reason;
    else if (read.value > (key === 'kcal' ? mostKcal : mostGrams)) {
      errors[key] =
        key === 'kcal'
          ? `Enter ${energy.format(mostKcal)} ${energy.unit} or less.`
          : `Enter ${formatNumber(mostGrams)} g or less.`;
    } else targets[field] = read.value;
  }
  return { targets: Object.keys(errors).length === 0 ? targets : null, errors };
}

/** Whether anything is in its fields. */
export const isBlank = (day: ManualDay): boolean =>
  !day.start?.fixed && Object.values(day.typed).every((t) => t.trim() === '');

/** All seven days with these targets. */
export const everyDay = (manual: readonly ManualDay[], targets: engine.EngineTargets): ManualDay[] =>
  manual.map((d) => ({ start: { ...(d.start ?? EVEN), fixed: targets }, typed: {} }));

// ── collaborative days ──

/**
 * The seven days with one changed. When none was changed before, they all
 * start from the week as it's worked out now, so that the others keep theirs.
 */
export function withDay(
  days: readonly engine.DayPlan[] | null,
  week: engine.WeekPlan | null,
  index: number,
  change: Partial<Pick<engine.DayPlan, 'calorieShare' | 'carbShare'>>,
): engine.DayPlan[] {
  const all = days ?? WEEK.map((i) => (week ? { ...EVEN, carbShare: plan.carbShareOf(week[i]!) } : EVEN));
  return all.map((d, i) => (i === index ? { ...d, ...change } : d));
}
