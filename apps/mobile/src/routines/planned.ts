import { type ScheduledSession, type WeekStart, addDays, nextSession } from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import type { RoutineRow, ScheduleMoveRow, ScheduleRow, WorkoutRow } from '../workout/types';

/*
 * The schedule on the phone: the shared engine (packages/shared/src/fitness/
 * schedule.ts, the same one `schedule/next` and MCP use) over the local rows,
 * so Today knows what's planned with no signal, and the Move session writes.
 */

export type { ScheduledSession };

/** A workout as the schedule reads it (finished or in progress: a started session counts as done). */
export type ScheduleWorkout = Pick<WorkoutRow, 'local_date' | 'started_at' | 'routine_id' | 'schedule_slot'>;

export interface ScheduleInput {
  schedule: ScheduleRow | null;
  moves: readonly ScheduleMoveRow[];
  /** When each move last changed (the last move for a day wins); ties by id. */
  moveStamps?: ReadonlyMap<string, string>;
  /** The live routines: a slot whose routine is gone is a rest day (as on the server). */
  routines: readonly RoutineRow[];
  workouts: readonly ScheduleWorkout[];
  /** The user's local date. */
  today: string;
}

export interface PlannedDay {
  /** The session due today, moves applied: Start fills its slot. */
  today: ScheduledSession | null;
  /** With nothing due today: the next session and when it's due (null: nothing in the next 4 weeks). */
  next: ScheduledSession | null;
  /** Nothing is due because today's scheduled session is already started or done. */
  doneToday: boolean;
}

export type PlanToday = (input: ScheduleInput) => PlannedDay | null;

/** Moves in the order the engine reads them: by day, then oldest change first, so the last one wins. */
export function orderedMoves(
  moves: readonly ScheduleMoveRow[],
  stamps: ReadonlyMap<string, string> = new Map(),
): ScheduleMoveRow[] {
  const at = (m: ScheduleMoveRow) => stamps.get(m.id) ?? '';
  return [...moves].sort((a, b) =>
    a.from_date !== b.from_date
      ? a.from_date < b.from_date
        ? -1
        : 1
      : at(a) !== at(b)
        ? at(a) < at(b)
          ? -1
          : 1
        : a.id < b.id
          ? -1
          : 1,
  );
}

/** Today's plan from the active schedule; null without one. */
export const planToday: PlanToday = (input) => {
  const { schedule } = input;
  if (!schedule) return null;
  const live = new Set(input.routines.map((r) => r.id));
  const next = nextSession({
    schedule: {
      mode: schedule.mode,
      slots: schedule.slots.map((s) => ({
        slot: s.slot,
        routine_id: s.routine_id !== null && live.has(s.routine_id) ? s.routine_id : null,
      })),
    },
    moves: orderedMoves(input.moves, input.moveStamps),
    workouts: input.workouts.filter((w) => w.routine_id !== null),
    today: input.today,
  });
  const scheduled = new Set(schedule.slots.flatMap((s) => (s.routine_id ? [s.routine_id] : [])));
  const doneToday = input.workouts.some(
    (w) => w.local_date === input.today && w.routine_id !== null && scheduled.has(w.routine_id),
  );
  if (next && next.date === input.today) return { today: next, next: null, doneToday: false };
  return { today: null, next, doneToday };
};

/**
 * The day a session's move is keyed by: the day it's due by the plan (the
 * engine's `due`, an overdue rotation session's past due day rather than
 * today, where it shows), so the move still holds on the days after.
 */
export const plannedDay = (s: ScheduledSession) => s.due;

/**
 * Where "Put back where planned" would put a moved session, or null when it
 * can't: weekly, its planned day, only if that's today or later (an earlier
 * one is past, so the session would be gone); rotation, its due day, or today
 * for an overdue one (where it shows).
 */
export function putBackDay(s: ScheduledSession, mode: ScheduleRow['mode'], today: string): string | null {
  if (s.moved_from === null) return null;
  if (mode === 'rotation') return s.moved_from < today ? today : s.moved_from;
  return s.moved_from >= today ? s.moved_from : null;
}

/** The days a session can move to: from today, the next `days` days but the one it's on. */
export function moveChoices(s: ScheduledSession, today: string, days = 7): string[] {
  const out: string[] = [];
  for (let i = 0; i <= days; i++) {
    const d = addDays(today, i);
    if (d !== s.date) out.push(d);
  }
  return out;
}

/**
 * Moves a session to `to` without changing the plan: the move for the day it
 * was planned for is set (or replaced: one row per day; any older duplicates
 * from other phones are removed). Moving it back to its planned day removes
 * the move. A day before today is refused (the engine ignores those).
 */
export function moveWrites(
  s: ScheduledSession,
  to: string,
  moves: readonly ScheduleMoveRow[],
  today: string,
  newId: () => string,
): LocalWrite[] {
  if (to < today) throw new Error('A session can only move to today or later');
  const from = plannedDay(s);
  const same = moves.filter((m) => m.from_date === from);
  if (to === from)
    return same.map((m): LocalWrite => ({ table: 'fit_schedule_moves', op: 'delete', id: m.id }));
  const keep = same[0];
  return [
    {
      table: 'fit_schedule_moves',
      op: 'upsert',
      row: { id: keep?.id ?? newId(), from_date: from, to_date: to },
    },
    ...same
      .filter((m) => m !== keep)
      .map((m): LocalWrite => ({ table: 'fit_schedule_moves', op: 'delete', id: m.id })),
  ];
}

/** Puts a moved session back on the day it was planned for (see `putBackDay`). */
export function undoMoveWrites(s: ScheduledSession, moves: readonly ScheduleMoveRow[]): LocalWrite[] {
  if (s.moved_from === null) return [];
  return moves
    .filter((m) => m.from_date === s.moved_from || m.from_date === s.due)
    .map((m): LocalWrite => ({ table: 'fit_schedule_moves', op: 'delete', id: m.id }));
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today", "Tomorrow", else "Thu, Dec 3" (a local date, no time zone involved). */
export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  const d = new Date(`${date}T12:00:00Z`);
  return `${DAY_NAMES[d.getUTCDay()]}, ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** The week start the history and calendar use: the schedule's, else Monday. */
export const weekStartOf = (schedule: ScheduleRow | null): WeekStart => schedule?.week_start ?? 'mon';

export const WEEKDAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A routine's title, "Rest" for none, and a note for one deleted since. */
export const slotTitle = (id: string | null, routines: readonly RoutineRow[]) =>
  id === null ? 'Rest' : (routines.find((r) => r.id === id)?.title ?? 'A deleted routine');

/** The schedule as lines ("Mon: Push A", "Day 2: Rest") for the summary. */
export function describeSchedule(schedule: ScheduleRow, routines: readonly RoutineRow[]): string[] {
  return [...schedule.slots]
    .sort((a, b) => a.slot - b.slot)
    .map((s) =>
      schedule.mode === 'weekly'
        ? `${WEEKDAY[s.slot] ?? `Day ${s.slot}`}: ${slotTitle(s.routine_id, routines)}`
        : `Day ${s.slot + 1}: ${slotTitle(s.routine_id, routines)}`,
    );
}
