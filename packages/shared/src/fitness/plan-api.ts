import { z } from 'zod';
import { fitnessRowId, fitnessRowSchemas } from '../sync/fitness-rows.js';
import { isStatDate, MAX_STAT_DATE, MIN_STAT_DATE } from './dates.js';
import { SCHEDULE_HORIZON_DAYS } from './schedule.js';

/**
 * `/fitness/v1` planning (F5): settings and modules, the schedule and its
 * moves, the next session, and starting a workout from a routine. Field
 * names are the synced rows' columns; everything is metric.
 */

const rows = fitnessRowSchemas;
/** A local date the day arithmetic accepts. */
const planDate = z.iso.date().refine(isStatDate, `must be between ${MIN_STAT_DATE} and ${MAX_STAT_DATE}`);

// ── Settings ──

/** Areas of the app the web and mobile apps can hide. Unknown keys are kept as given. */
export const FITNESS_MODULES = ['cardio', 'body', 'photos', 'progression'] as const;
export type FitnessModule = (typeof FITNESS_MODULES)[number];

/** What an account without a settings row gets (every module on). */
export const DEFAULT_FITNESS_SETTINGS = {
  modules: Object.fromEntries(FITNESS_MODULES.map((m) => [m, true])) as Record<string, boolean>,
  unit_weight: 'kg',
  unit_distance: 'km',
  unit_length: 'cm',
  weight_step: 2.5,
  weight_step_unit: 'kg',
  warmup_scheme: null,
  goal_weight_min_kg: null,
  goal_weight_max_kg: null,
  default_rest_seconds: null,
  active_gym_id: null,
} as const satisfies Omit<z.infer<typeof rows.fit_settings>, 'id'>;

const goalOrder = (s: { goal_weight_min_kg?: number | null; goal_weight_max_kg?: number | null }) =>
  s.goal_weight_min_kg == null ||
  s.goal_weight_max_kg == null ||
  s.goal_weight_min_kg <= s.goal_weight_max_kg;

/** The account's settings; `modules` lists every known module (on unless switched off). */
export const fitnessSettings = rows.fit_settings.omit({ id: true }).meta({ id: 'FitSettings' });
export type FitnessSettings = z.infer<typeof fitnessSettings>;

/**
 * Changes the settings given (null clears a nullable one). `modules` merges:
 * the modules named change and the rest stay as they are.
 */
export const updateFitnessSettingsBody = rows.fit_settings
  .omit({ id: true })
  .partial()
  .refine(goalOrder, 'goal_weight_min_kg is more than goal_weight_max_kg')
  .meta({ id: 'UpdateFitSettings' });
export type UpdateFitnessSettingsBody = z.infer<typeof updateFitnessSettingsBody>;

// ── Schedule ──

export const schedule = rows.fit_schedule.meta({ id: 'FitSchedule' });
export type Schedule = z.infer<typeof schedule>;
export const scheduleMove = rows.fit_schedule_moves.meta({ id: 'FitScheduleMove' });
export type ScheduleMove = z.infer<typeof scheduleMove>;

export const scheduleView = z
  .object({
    /** The active schedule; null without one. */
    schedule: schedule.nullable(),
    /** Every move, by `from_date`. */
    moves: z.array(scheduleMove),
  })
  .meta({ id: 'FitScheduleView' });
export type ScheduleView = z.infer<typeof scheduleView>;

const weeklySlotsOk = (b: { mode: string; slots: { slot: number }[] }) =>
  b.mode !== 'weekly' || b.slots.every((s) => s.slot >= 1 && s.slot <= 7);

/** Replaces the active schedule (any other schedule row stops being active). */
export const putScheduleBody = z
  .object({
    /** Kept when the active schedule already has one; otherwise made by the server unless given. */
    id: fitnessRowId.optional(),
    mode: rows.fit_schedule.shape.mode,
    week_start: rows.fit_schedule.shape.week_start.default('mon'),
    slots: rows.fit_schedule.shape.slots,
  })
  .refine(weeklySlotsOk, 'weekly slots are ISO weekdays, 1 (Monday) to 7 (Sunday)')
  .meta({ id: 'PutFitSchedule' });
export type PutScheduleBody = z.infer<typeof putScheduleBody>;

export const createScheduleMoveBody = z
  .object({
    /** Client-made; re-sending the same id replaces that move. */
    id: fitnessRowId.optional(),
    from_date: planDate,
    to_date: planDate,
  })
  .refine((b) => b.from_date !== b.to_date, 'from_date and to_date are the same day')
  .meta({ id: 'CreateFitScheduleMove' });
export type CreateScheduleMoveBody = z.infer<typeof createScheduleMoveBody>;

export const scheduleNextQuery = z.object({
  /** The caller's local date (the server doesn't know the user's timezone). */
  today: planDate,
});

export const scheduledSession = z
  .object({
    date: z.iso.date(),
    /** A weekday (weekly, 1 = Monday) or a rotation position; pass it to `routines/:id/start` as `schedule_slot`. */
    slot: z.number().int(),
    routine_id: z.string(),
    routine_title: z.string(),
    /** The day it was planned for, when a move put it on `date`. */
    moved_from: z.iso.date().nullable(),
    /** The day the plan had it due, before moves and before an overdue session is brought to today. Key `schedule/moves` by this `from_date`. */
    due: z.iso.date().optional(),
  })
  .meta({ id: 'FitScheduledSession' });
export type ScheduledSessionOut = z.infer<typeof scheduledSession>;

export const scheduleNext = z
  .object({
    /** Null: no active schedule, or nothing planned in the next SCHEDULE_HORIZON_DAYS days. */
    next: scheduledSession.nullable(),
  })
  .meta({ id: 'FitScheduleNext', description: `Looks ${SCHEDULE_HORIZON_DAYS} days ahead.` });

// ── Starting a routine ──

export const startRoutineBody = z
  .object({
    /** The new workout's id, made by the client: starting again with it returns that workout (200). */
    id: fitnessRowId,
    /** The caller's local date (the server doesn't know the user's timezone). */
    local_date: planDate,
    /** UTC instant; defaults to now. */
    started_at: rows.fit_workouts.shape.started_at.optional(),
    /** Defaults to the routine's title. */
    title: rows.fit_workouts.shape.title.optional(),
    /**
     * The schedule slot this session fills: `slot` from `schedule/next` (a
     * number), or the same as text. Stored as text ("2").
     */
    schedule_slot: z
      .union([z.number().int().min(0).max(1_000_000), rows.fit_workouts.shape.schedule_slot])
      .optional(),
  })
  .meta({ id: 'StartFitRoutine' });
export type StartRoutineBody = z.infer<typeof startRoutineBody>;

/** A start's `schedule_slot` as stored: text ("2"), or null. */
export const scheduleSlotText = (slot: StartRoutineBody['schedule_slot']): string | null =>
  slot === undefined || slot === null ? null : String(slot);
