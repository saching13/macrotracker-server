import type { LoggedWorkout, WeekStart } from '@macrotracker/shared';
import type { RoutineRow, ScheduleMoveRow, ScheduleRow } from '../workout/types';

/*
 * FOLLOW-UP (server phase F5): the schedule.
 *
 * The schedule engine (packages/shared/src/fitness/schedule.ts: weekly slots
 * or an A/B/C rotation, with moved sessions applied) and its settings are
 * being built on the server side in F5. Until it lands, the phone only shows
 * the schedule a synced `fit_schedule` row describes (read-only, on the
 * Routines screen) and Today lists the routines to start by hand.
 *
 * When it lands, the phone plugs it in here and nowhere else:
 * - `PlanToday` wraps the engine's "what's due on this date" over the local
 *   rows, so Today can show the planned routine (or the rest day and when the
 *   next session is due) and start it with its `slot`;
 * - the schedule editor (mode, week start, slots, Move session) writes
 *   `fit_schedule` / `fit_schedule_moves` rows through LiveWorkout.save,
 *   like the routine editor does.
 */

export interface ScheduleInput {
  schedule: ScheduleRow | null;
  moves: readonly ScheduleMoveRow[];
  routines: readonly RoutineRow[];
  /** Every local workout (the rotation advances on finished ones). */
  history: readonly LoggedWorkout[];
  /** The user's local date. */
  today: string;
}

export interface PlannedDay {
  date: string;
  /** Null on a rest day. */
  routineId: string | null;
  /** The slot it fills (`fit_workouts.schedule_slot`). */
  slot: string | null;
  /** Moved here from another day. */
  movedFrom: string | null;
  /** On a rest day: the next date with a session. */
  nextDue: string | null;
}

export type PlanToday = (input: ScheduleInput) => PlannedDay | null;

/** Until the engine arrives: nothing is planned, and Today offers the routines. */
export const noPlan: PlanToday = () => null;

/** The week start the history and calendar use: the schedule's, else Monday. */
export const weekStartOf = (schedule: ScheduleRow | null): WeekStart => schedule?.week_start ?? 'mon';

const WEEKDAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The schedule as lines ("Mon: Push A", "Day 2: Rest") for the read-only summary. */
export function describeSchedule(schedule: ScheduleRow, routines: readonly RoutineRow[]): string[] {
  const title = (id: string | null) =>
    id === null ? 'Rest' : (routines.find((r) => r.id === id)?.title ?? 'A deleted routine');
  return [...schedule.slots]
    .sort((a, b) => a.slot - b.slot)
    .map((s) =>
      schedule.mode === 'weekly'
        ? `${WEEKDAY[s.slot] ?? `Day ${s.slot}`}: ${title(s.routine_id)}`
        : `Day ${s.slot + 1}: ${title(s.routine_id)}`,
    );
}
