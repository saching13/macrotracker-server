import {
  type Equipment,
  type Gym,
  type Loader,
  type WeightUnit,
  fitnessRowSchemas,
  gymLoader,
  gymOf,
  plateLine,
} from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import type { GymRow, SettingsRow } from '../workout/types';
import { settingsWrite } from './settings';

/*
 * Gyms (F7): each gym's bars, plates, dumbbells, kettlebells and machine
 * stacks, in the gym's unit, as one synced `fit_gyms` row. The active gym
 * (`fit_settings.active_gym_id`) is what targets and warm-ups round to, and
 * what the plate line on a set row is worked out for (packages/shared
 * fitness/plates.ts). The editor works on a draft (`GymDraft`) of text
 * fields and turns it into a row only on save, checked against the shared
 * row schema.
 */

/** A starting gym for each unit: a standard bar and plate set. */
export function starterGym(id: string, unit: WeightUnit): GymRow {
  return unit === 'lb'
    ? {
        id,
        name: 'My gym',
        unit,
        bars: [{ name: 'Barbell', weight: 45, exercise_ids: [] }],
        plates: [45, 35, 25, 10, 5, 2.5].map((weight) => ({ weight, unit, count: 4 })),
        dumbbells: [{ min: 5, max: 100, step: 5 }],
        kettlebells: [],
        machines: [],
        notes: null,
      }
    : {
        id,
        name: 'My gym',
        unit,
        bars: [{ name: 'Barbell', weight: 20, exercise_ids: [] }],
        plates: [25, 20, 15, 10, 5, 2.5, 1.25].map((weight) => ({ weight, unit, count: 4 })),
        dumbbells: [{ min: 2, max: 50, step: 2 }],
        kettlebells: [],
        machines: [],
        notes: null,
      };
}

// ── The editor's draft: text fields, parsed on save ──

export interface BarDraft {
  name: string;
  weight: string;
  exercise_ids: string[];
}
export interface PlateDraft {
  weight: string;
  unit: WeightUnit;
  count: string;
}
export interface RangeDraft {
  min: string;
  max: string;
  step: string;
}
export interface MachineDraft {
  id: string;
  name: string;
  /** "10–100 by 5", or pins "9, 18, 27". */
  min: string;
  max: string;
  step: string;
  pins: string;
  add_ons: string;
  exercise_ids: string[];
}
export interface GymDraft {
  id: string;
  name: string;
  unit: WeightUnit;
  bars: BarDraft[];
  plates: PlateDraft[];
  dumbbells: RangeDraft[];
  kettlebells: string;
  machines: MachineDraft[];
  notes: string;
}

const t = (x: number) => String(Number(x.toFixed(3)));
const list = (xs: readonly number[]) => xs.map(t).join(', ');

export function draftOf(g: GymRow): GymDraft {
  return {
    id: g.id,
    name: g.name,
    unit: g.unit,
    bars: g.bars.map((b) => ({ name: b.name, weight: t(b.weight), exercise_ids: [...b.exercise_ids] })),
    plates: g.plates.map((p) => ({ weight: t(p.weight), unit: p.unit, count: String(p.count) })),
    dumbbells: g.dumbbells.map((r) => ({ min: t(r.min), max: t(r.max), step: t(r.step) })),
    kettlebells: list(g.kettlebells),
    machines: g.machines.map((m) => ({
      id: m.id,
      name: m.name,
      min: m.range ? t(m.range.min) : '',
      max: m.range ? t(m.range.max) : '',
      step: m.range ? t(m.range.step) : '',
      pins: list(m.stack),
      add_ons: list(m.add_ons),
      exercise_ids: [...m.exercise_ids],
    })),
    notes: g.notes ?? '',
  };
}

const parseNum = (s: string, what: string): number => {
  const v = Number(s.trim().replace(',', '.'));
  if (s.trim() === '' || !Number.isFinite(v)) throw new Error(`${what}: enter a number`);
  return v;
};
const parseList = (s: string, what: string): number[] =>
  s
    .split(/[,;\s]+/)
    .filter((x) => x !== '')
    .map((x) => parseNum(x, what));

/** The draft as a row; throws with a message for the first field that isn't valid. */
export function rowOf(d: GymDraft): GymRow {
  const row: GymRow = {
    id: d.id,
    name: d.name.trim(),
    unit: d.unit,
    bars: d.bars.map((b, i) => ({
      name: b.name.trim() || `Bar ${i + 1}`,
      weight: parseNum(b.weight, `Bar ${i + 1} weight`),
      exercise_ids: b.exercise_ids,
    })),
    plates: d.plates.map((p, i) => ({
      weight: parseNum(p.weight, `Plate ${i + 1}`),
      unit: p.unit,
      count: parseNum(p.count, `Plate ${i + 1} count`),
    })),
    dumbbells: d.dumbbells.map((r, i) => {
      const min = parseNum(r.min, `Dumbbells ${i + 1} from`);
      const max = r.max.trim() === '' ? min : parseNum(r.max, `Dumbbells ${i + 1} to`);
      const step = r.step.trim() === '' ? 1 : parseNum(r.step, `Dumbbells ${i + 1} step`);
      return { min, max, step };
    }),
    kettlebells: parseList(d.kettlebells, 'Kettlebells'),
    machines: d.machines.map((m, i) => {
      const what = m.name.trim() || `Machine ${i + 1}`;
      const ranged = m.min.trim() !== '' || m.max.trim() !== '';
      return {
        id: m.id,
        name: what,
        stack: parseList(m.pins, `${what} pins`),
        range: ranged
          ? {
              min: parseNum(m.min, `${what} from`),
              max: parseNum(m.max, `${what} to`),
              step: parseNum(m.step || '5', `${what} step`),
            }
          : null,
        add_ons: parseList(m.add_ons, `${what} add-ons`),
        exercise_ids: m.exercise_ids,
      };
    }),
    notes: d.notes.trim() || null,
  };
  if (!row.name) throw new Error('Give the gym a name');
  row.machines.forEach((m) => {
    if (!m.range && m.stack.length === 0)
      throw new Error(`${m.name}: give its stack (from, to, step) or pins`);
  });
  const parsed = fitnessRowSchemas.fit_gyms.safeParse(row);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${issue?.path.join(' ') ?? 'gym'}: ${issue?.message ?? 'not valid'}`);
  }
  return parsed.data;
}

// ── Draft edits ──

export const addBar = (d: GymDraft): GymDraft => ({
  ...d,
  bars: [...d.bars, { name: '', weight: d.unit === 'lb' ? '45' : '20', exercise_ids: [] }],
});
export const addPlate = (d: GymDraft): GymDraft => ({
  ...d,
  plates: [...d.plates, { weight: '', unit: d.unit, count: '2' }],
});
export const addDumbbells = (d: GymDraft): GymDraft => ({
  ...d,
  dumbbells: [...d.dumbbells, { min: '', max: '', step: d.unit === 'lb' ? '5' : '2' }],
});
export const addMachine = (d: GymDraft, id: string): GymDraft => ({
  ...d,
  machines: [
    ...d.machines,
    {
      id,
      name: '',
      min: '',
      max: '',
      step: d.unit === 'lb' ? '10' : '5',
      pins: '',
      add_ons: '',
      exercise_ids: [],
    },
  ],
});

type Lists = 'bars' | 'plates' | 'dumbbells' | 'machines';
export function removeAt<K extends Lists>(d: GymDraft, key: K, i: number): GymDraft {
  return { ...d, [key]: (d[key] as unknown[]).filter((_, j) => j !== i) };
}
export function updateAt<K extends Lists>(
  d: GymDraft,
  key: K,
  i: number,
  patch: Partial<GymDraft[K][number]>,
): GymDraft {
  return { ...d, [key]: (d[key] as object[]).map((x, j) => (j === i ? { ...x, ...patch } : x)) };
}

/** Lists or unlists an exercise on a bar or machine (it then uses that one; one place at a time). */
export function toggleExercise(
  d: GymDraft,
  key: 'bars' | 'machines',
  i: number,
  exerciseId: string,
): GymDraft {
  const on = d[key][i]?.exercise_ids.includes(exerciseId) ?? false;
  const strip = <T extends { exercise_ids: string[] }>(xs: T[]) =>
    xs.map((x) => ({ ...x, exercise_ids: x.exercise_ids.filter((e) => e !== exerciseId) }));
  const next = { ...d, bars: strip(d.bars), machines: strip(d.machines) };
  if (on) return next;
  return updateAt(next, key, i, {
    exercise_ids: [...next[key][i]!.exercise_ids, exerciseId],
  } as Partial<GymDraft[typeof key][number]>);
}

// ── Writes ──

/** Saves the gym; `active` makes it the active gym, or stops it being the active one. */
export function gymWrites(d: GymDraft, settings: SettingsRow | null, active: boolean): LocalWrite[] {
  const row = rowOf(d);
  const writes: LocalWrite[] = [{ table: 'fit_gyms', op: 'upsert', row: { ...row } }];
  const isActive = (settings?.active_gym_id ?? null) === row.id;
  if (active !== isActive) writes.push(settingsWrite(settings, { active_gym_id: active ? row.id : null }));
  return writes;
}

/** Deletes a gym; when it was the active one, no gym is. */
export function deleteGymWrites(id: string, settings: SettingsRow | null): LocalWrite[] {
  const writes: LocalWrite[] = [{ table: 'fit_gyms', op: 'delete', id }];
  if (settings?.active_gym_id === id) writes.push(settingsWrite(settings, { active_gym_id: null }));
  return writes;
}

/** The active gym's row, or null (none set, or it was deleted). */
export function activeGym(gyms: readonly GymRow[], settings: SettingsRow | null | undefined): GymRow | null {
  const id = settings?.active_gym_id ?? null;
  return id === null ? null : (gyms.find((g) => g.id === id) ?? null);
}

/** A gym row as plate math reads it. */
export const gymSpec = (g: GymRow): Gym => gymOf(g);

/** "45 lb bar, 6 plates, dumbbells 5–100" (the gym list's subtitle). */
export function gymSummary(g: GymRow): string {
  const parts: string[] = [];
  if (g.bars[0]) parts.push(`${t(g.bars[0].weight)} ${g.unit} bar`);
  const plates = g.plates.reduce((n, p) => n + p.count, 0);
  if (plates) parts.push(`${plates} plates`);
  if (g.dumbbells.length) {
    const lo = Math.min(...g.dumbbells.map((r) => r.min));
    const hi = Math.max(...g.dumbbells.map((r) => r.max));
    parts.push(lo === hi ? `dumbbell ${t(lo)}` : `dumbbells ${t(lo)}–${t(hi)}`);
  }
  if (g.machines.length) parts.push(`${g.machines.length} machine${g.machines.length === 1 ? '' : 's'}`);
  return parts.join(', ') || 'No equipment yet';
}

// ── The plate line on a set row ──

/** The active gym's loader for an exercise, or null (no gym, or no plate math for it). */
export function loaderFor(
  gym: Gym | null | undefined,
  exercise: { id: string; equipment: Equipment } | null | undefined,
): Loader | null {
  if (!gym || !exercise) return null;
  return gymLoader(gym, { equipment: exercise.equipment, exercise_id: exercise.id });
}

export { plateLine };
