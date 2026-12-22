import {
  DEFAULT_FITNESS_SETTINGS,
  FITNESS_MODULES,
  type FitnessModule,
  type WarmupStep,
  type WeightUnit,
  fitnessRowSchemas,
  units,
} from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import type { SettingsRow } from '../workout/types';

/*
 * Settings: the account's one `fit_settings` row (id `me`). Every change
 * writes the whole row through LiveWorkout.save, starting from the defaults
 * when the account has none yet, and is checked against the shared row
 * schema and rules first (goal min ≤ max).
 */

export type SettingsPatch = Partial<Omit<SettingsRow, 'id'>>;

/** The account's settings, or the defaults (every module on). */
export function settingsBase(row: SettingsRow | null | undefined): SettingsRow {
  if (row) return row;
  return {
    id: 'me',
    ...DEFAULT_FITNESS_SETTINGS,
    modules: { ...DEFAULT_FITNESS_SETTINGS.modules },
    warmup_scheme: null,
  };
}

/** The settings with `patch` applied (`modules` merges), as one write. Throws when it isn't valid. */
export function settingsWrite(row: SettingsRow | null | undefined, patch: SettingsPatch): LocalWrite {
  const base = settingsBase(row);
  const next = {
    ...base,
    ...patch,
    modules: { ...base.modules, ...patch.modules },
    id: 'me' as const,
  };
  if (
    next.goal_weight_min_kg !== null &&
    next.goal_weight_max_kg !== null &&
    next.goal_weight_min_kg > next.goal_weight_max_kg
  ) {
    throw new Error('The goal’s low end is above its high end');
  }
  const parsed = fitnessRowSchemas.fit_settings.safeParse(next);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Those settings are not valid');
  return { table: 'fit_settings', op: 'upsert', row: { ...parsed.data } };
}

/** A change: a patch, or one worked out from the row as it stands when it's written. */
export type SettingsChange = SettingsPatch | ((row: SettingsRow | null) => SettingsPatch);

/**
 * Settings writes one at a time, each built from the row as it stands when
 * its turn comes (after the previous write is read back), so quick changes
 * (two toggles in a row) don't overwrite each other with a stale row. A
 * failed change doesn't stop the ones after it.
 */
export function settingsWriter(live: {
  getSnapshot(): { settings: SettingsRow | null };
  save(writes: LocalWrite[]): Promise<void>;
}) {
  let tail: Promise<unknown> = Promise.resolve();
  return (change: SettingsChange): Promise<void> => {
    const run = tail.then(async () => {
      const row = live.getSnapshot().settings;
      await live.save([settingsWrite(row, typeof change === 'function' ? change(row) : change)]);
    });
    tail = run.catch(() => undefined);
    return run;
  };
}

/** The rounding steps offered in each unit. */
export const STEP_CHOICES: Record<WeightUnit, readonly number[]> = {
  kg: [0.5, 1, 1.25, 2.5, 5],
  lb: [1, 2.5, 5, 10],
};

/** The default step in a unit: 2.5 kg, 5 lb. */
export const DEFAULT_STEP: Record<WeightUnit, number> = { kg: 2.5, lb: 5 };

/**
 * Switching the weight unit also moves the rounding step into it (to the
 * unit's default, unless the step is already in that unit), so a lb user's
 * targets go up by 5 lb, not 5.51 lb.
 */
export function weightUnitPatch(row: SettingsRow | null | undefined, unit: WeightUnit): SettingsPatch {
  const base = settingsBase(row);
  if (base.weight_step_unit === unit) return { unit_weight: unit };
  return { unit_weight: unit, weight_step: DEFAULT_STEP[unit], weight_step_unit: unit };
}

/** The default rest choices, seconds. */
export const REST_CHOICES = [60, 90, 120, 150, 180, 240] as const;

export interface WarmupPreset {
  key: string;
  label: string;
  /** Null: the built-in default. An empty scheme adds no warm-ups. */
  scheme: WarmupStep[] | null;
}

export const WARMUP_PRESETS: readonly WarmupPreset[] = [
  { key: 'default', label: 'Bar × 10, 40% × 5, 60% × 3, 80% × 2', scheme: null },
  {
    key: 'short',
    label: '50% × 5, 75% × 3',
    scheme: [
      { percent: 50, reps: 5 },
      { percent: 75, reps: 3 },
    ],
  },
  {
    key: 'long',
    label: 'Bar × 10, 30% × 8, 50% × 5, 70% × 3, 85% × 1',
    scheme: [
      { percent: null, reps: 10 },
      { percent: 30, reps: 8 },
      { percent: 50, reps: 5 },
      { percent: 70, reps: 3 },
      { percent: 85, reps: 1 },
    ],
  },
  { key: 'none', label: 'No warm-up sets', scheme: [] },
];

const sameScheme = (a: readonly WarmupStep[] | null, b: readonly WarmupStep[] | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The preset a scheme is, or null for one set elsewhere (the web). */
export const warmupPresetOf = (scheme: WarmupStep[] | null): WarmupPreset | null =>
  WARMUP_PRESETS.find((p) => sameScheme(p.scheme, scheme)) ?? null;

export const MODULE_LABEL: Record<FitnessModule, { title: string; detail: string }> = {
  cardio: { title: 'Cardio', detail: 'Distance exercises in the exercise picker' },
  body: { title: 'Body', detail: 'Measurements on the Progress tab' },
  photos: { title: 'Progress Photos', detail: 'Photos by pose on the Progress tab' },
  progression: { title: 'Progression', detail: 'Targets that go up from your last session' },
};

export { FITNESS_MODULES };

/**
 * A goal weight typed in the user's unit → kg; empty clears it. Throws on
 * something that isn't a weight.
 */
export function parseGoal(text: string, unit: WeightUnit): number | null {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const v = Number(t);
  if (!Number.isFinite(v) || v <= 0 || v > units.kgToDisplay(1000, unit)) {
    throw new Error('Enter a weight, or leave it empty');
  }
  return units.displayToKg(v, unit);
}

/** A stored goal in the user's unit, for its field ("" when unset). */
export const goalText = (kg: number | null, unit: WeightUnit) =>
  kg === null ? '' : String(Number(units.kgToDisplay(kg, unit).toFixed(1)));
