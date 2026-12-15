import { z } from 'zod';
import { fitnessRowId, fitnessRowSchemas, gymBar, gymMachine } from '../sync/fitness-rows.js';
import { EQUIPMENT, WEIGHT_UNITS } from './enums.js';
import { LOAD_POLICIES } from './plates.js';

/**
 * `/fitness/v1` gyms and plate math (F7). A gym is one synced row
 * (`fit_gyms`); its equipment is in the gym's unit. The active gym is
 * `active_gym_id` in the settings.
 */

const rows = fitnessRowSchemas;

export const gym = rows.fit_gyms.meta({ id: 'FitGym' });
export type GymOut = z.infer<typeof gym>;

export const gymList = z
  .object({
    gyms: z.array(gym),
    /** The gym targets round for (settings `active_gym_id`); null when none is, or it was deleted. */
    active_gym_id: z.string().nullable(),
  })
  .meta({ id: 'FitGymList' });
export type GymList = z.infer<typeof gymList>;

const barInput = gymBar.extend({ exercise_ids: gymBar.shape.exercise_ids.default([]) });
const machineInput = gymMachine.extend({
  /** Made by the server when left out. */
  id: fitnessRowId.optional(),
  stack: gymMachine.shape.stack.default([]),
  range: gymMachine.shape.range.default(null),
  add_ons: gymMachine.shape.add_ons.default([]),
  exercise_ids: gymMachine.shape.exercise_ids.default([]),
});

const machineIdsUnique = (b: { machines: { id?: string | undefined }[] }) => {
  const ids = b.machines.flatMap((m) => (m.id ? [m.id] : []));
  return new Set(ids).size === ids.length;
};

const gymFields = z.object({
  name: rows.fit_gyms.shape.name,
  unit: rows.fit_gyms.shape.unit,
  bars: z.array(barInput).max(20).default([]),
  plates: rows.fit_gyms.shape.plates.default([]),
  dumbbells: rows.fit_gyms.shape.dumbbells.default([]),
  kettlebells: rows.fit_gyms.shape.kettlebells.default([]),
  machines: z.array(machineInput).max(100).default([]),
  notes: rows.fit_gyms.shape.notes.default(null),
});

/** A whole gym. Sending an existing id again replaces that gym (200). */
export const createGymBody = gymFields
  .extend({
    /** Client-made; made by the server when left out. */
    id: fitnessRowId.optional(),
    /** Make it the active gym (settings `active_gym_id`). */
    active: z.boolean().optional(),
  })
  .refine(machineIdsUnique, 'machine ids repeat')
  .meta({ id: 'CreateFitGym' });
export type CreateGymBody = z.infer<typeof createGymBody>;

/** Replaces the gym's fields. */
export const putGymBody = gymFields
  .extend({ active: z.boolean().optional() })
  .refine(machineIdsUnique, 'machine ids repeat')
  .meta({ id: 'PutFitGym' });
export type PutGymBody = z.infer<typeof putGymBody>;

// ── Plate math ──

const plateOnBar = z.object({ weight: z.number(), unit: z.enum(WEIGHT_UNITS) });

export const plateLoadSchema = z
  .object({
    kind: z.enum(['barbell', 'dumbbell', 'kettlebell', 'machine', 'plate']),
    /** The gym's unit, which `total`, the bar, the stack and the add-ons are in. */
    unit: z.enum(WEIGHT_UNITS),
    total: z.number(),
    weight_kg: z.number(),
    /** The total is the weight asked for. */
    exact: z.boolean(),
    bar: z.object({ name: z.string(), weight: z.number() }).nullable(),
    /** The plates on each side of the bar, heaviest first, each in its own unit. */
    per_side: z.array(plateOnBar),
    machine: z.object({ id: z.string(), name: z.string() }).nullable(),
    stack: z.number().nullable(),
    add_ons: z.array(z.number()),
    /** The load in a line, in the gym's unit: "20 + 2×(20, 5)". */
    text: z.string(),
  })
  .meta({ id: 'FitPlateLoad' });

export const platesQuery = z.object({
  /** The weight to load, in `unit`. */
  weight: z.coerce.number().min(0).max(2000),
  /** Defaults to the gym's unit. */
  unit: z.enum(WEIGHT_UNITS).optional(),
  /** Defaults to the active gym. */
  gym_id: fitnessRowId.optional(),
  /** The exercise: its equipment, and the bar or machine that lists it. */
  exercise_id: fitnessRowId.optional(),
  /** Without an exercise: `barbell` by default. */
  equipment: z.enum(EQUIPMENT).optional(),
  policy: z.enum(LOAD_POLICIES).default('nearest'),
});
export type PlatesQuery = z.infer<typeof platesQuery>;

export const plateMath = z
  .object({
    gym_id: z.string(),
    gym_name: z.string(),
    /** The weight asked for, in the gym's unit. */
    target: z.number(),
    unit: z.enum(WEIGHT_UNITS),
    /** Null when the gym has no plate math for this exercise (bands, body weight, an unlisted machine). */
    load: plateLoadSchema.nullable(),
    /** The closest loads either side of `load`, for "or …". */
    lighter: plateLoadSchema.nullable(),
    heavier: plateLoadSchema.nullable(),
  })
  .meta({ id: 'FitPlateMath' });
export type PlateMathOut = z.infer<typeof plateMath>;
