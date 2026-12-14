import { fromDay, toDay, weekdayOf } from '../engine/local-date.js';
import type { ScheduleSlot } from '../sync/fitness-rows.js';

/**
 * The training schedule (the plan's "Weekly or rotating schedule", an idea
 * from openGym). Pure: the schedule, its moves, the workouts done and
 * `today` (the user's local date) in; the next session out.
 *
 * - Weekly: `slot` is the ISO weekday (1 = Monday … 7 = Sunday). The next
 *   session is the first day from today whose slot has a routine that hasn't
 *   been done that day (a workout of that routine dated that day).
 * - Rotation: `slot` is the order (0, 1, …) and each slot is a day; a slot
 *   with no routine is a rest day. The next session is the first routine slot
 *   after the last one done, due as many days after that workout as slots
 *   were stepped (never before today). With nothing done yet, it's the first
 *   routine slot, today. A workout belongs to a slot by its `schedule_slot`
 *   (the slot number), else by its routine (the first slot with it).
 * - A move (`from_date` → `to_date`) moves the session planned for one day
 *   to another, and nothing else: the plan doesn't change. Each `from_date`
 *   counts once (the last move given for it wins). Weekly: a session moved
 *   to a day before today is gone (done early, say). Rotation: the due day
 *   is moved (an overdue session's past due day, else today, where it shows);
 *   a move to before today is ignored. Each session carries its `due` day,
 *   the key a new move should use.
 */

export interface ScheduleInput {
  schedule: { mode: 'weekly' | 'rotation'; slots: readonly ScheduleSlot[] } | null;
  moves: readonly { from_date: string; to_date: string }[];
  /** Workouts with a routine (any order); the ones that count are found here. */
  workouts: readonly {
    local_date: string;
    started_at?: string;
    routine_id: string | null;
    schedule_slot?: string | null;
  }[];
  /** The user's local date. */
  today: string;
}

export interface ScheduledSession {
  /** The local date it's due. */
  date: string;
  /** The slot: a weekday (weekly) or a rotation position. */
  slot: number;
  routine_id: string;
  /** The day it was planned for, when a move put it on `date`. */
  moved_from: string | null;
  /**
   * The day it's due by the plan, before any move and not clamped to today
   * (an overdue rotation session's past due day). A move of this session is
   * keyed by it (`from_date`), so it holds on the days after.
   */
  due: string;
}

/** How far ahead a weekly schedule is searched (moves can push a session out). */
export const SCHEDULE_HORIZON_DAYS = 28;

/** The last move for each `from_date`, in the order given. */
function movesByDay(moves: ScheduleInput['moves']): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of moves) if (m.from_date !== m.to_date) out.set(m.from_date, m.to_date);
  return out;
}

/** The sessions planned on each day from today over the horizon (weekly), moves applied, by date. */
export function weeklySessions(input: ScheduleInput, days = SCHEDULE_HORIZON_DAYS): ScheduledSession[] {
  const slots = input.schedule?.slots ?? [];
  const routineOn = (date: string) => {
    const slot = weekdayOf(toDay(date));
    const r = slots.find((s) => s.slot === slot)?.routine_id ?? null;
    return r === null ? null : { slot, routine_id: r };
  };
  const moved = movesByDay(input.moves);
  const start = toDay(input.today);
  const out: ScheduledSession[] = [];
  for (let d = start; d < start + days; d++) {
    const date = fromDay(d);
    // Its own session, unless it was moved away.
    const own = moved.has(date) ? null : routineOn(date);
    if (own) out.push({ date, ...own, moved_from: null, due: date });
  }
  // Sessions moved onto a day in range (from any day, earlier ones included).
  for (const [from, to] of moved) {
    const d = toDay(to);
    if (d < start || d >= start + days) continue;
    const s = routineOn(from);
    if (s) out.push({ date: to, ...s, moved_from: from, due: from });
  }
  // By date; on one date, the session planned for the earlier day first.
  const planned = (x: ScheduledSession) => x.moved_from ?? x.date;
  return out.sort((a, b) =>
    a.date !== b.date
      ? a.date < b.date
        ? -1
        : 1
      : planned(a) < planned(b)
        ? -1
        : planned(a) > planned(b)
          ? 1
          : 0,
  );
}

const doneOn = (input: ScheduleInput, date: string, routineId: string) =>
  input.workouts.some((w) => w.local_date === date && w.routine_id === routineId);

/** Newest first: local date, then start. */
function newestFirst(ws: ScheduleInput['workouts']) {
  return [...ws].sort((a, b) =>
    a.local_date !== b.local_date
      ? a.local_date < b.local_date
        ? 1
        : -1
      : Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? '') || 0,
  );
}

/** The next rotation session. */
function nextInRotation(input: ScheduleInput): ScheduledSession | null {
  const order = [...(input.schedule?.slots ?? [])].sort((a, b) => a.slot - b.slot);
  if (!order.some((s) => s.routine_id !== null)) return null;
  const today = toDay(input.today);

  // The last slot done: by the workout's schedule_slot, else its routine.
  let lastIdx = -1;
  let lastDay = 0;
  for (const w of newestFirst(input.workouts)) {
    if (toDay(w.local_date) > today || w.routine_id === null) continue;
    const bySlot =
      w.schedule_slot != null && /^\d+$/.test(w.schedule_slot)
        ? order.findIndex((s) => s.slot === Number(w.schedule_slot) && s.routine_id === w.routine_id)
        : -1;
    const idx = bySlot >= 0 ? bySlot : order.findIndex((s) => s.routine_id === w.routine_id);
    if (idx >= 0) {
      lastIdx = idx;
      lastDay = toDay(w.local_date);
      break;
    }
  }

  let idx: number;
  let due: number;
  if (lastIdx < 0) {
    idx = order.findIndex((s) => s.routine_id !== null);
    due = today;
  } else {
    let k = 1;
    while (order[(lastIdx + k) % order.length]!.routine_id === null) k++;
    idx = (lastIdx + k) % order.length;
    due = lastDay + k;
  }
  const s = order[idx]!;
  // A move is keyed by the day the session was due, which may be past (overdue);
  // shown on today, it may also have been moved from today.
  const moves = movesByDay(input.moves);
  const date = fromDay(Math.max(today, due));
  for (const from of new Set([fromDay(due), date])) {
    const to = moves.get(from);
    if (to !== undefined && toDay(to) >= today) {
      return { date: to, slot: s.slot, routine_id: s.routine_id!, moved_from: from, due: fromDay(due) };
    }
  }
  return { date, slot: s.slot, routine_id: s.routine_id!, moved_from: null, due: fromDay(due) };
}

/** The next session from today, or null (no schedule, or nothing planned within the horizon). */
export function nextSession(input: ScheduleInput): ScheduledSession | null {
  if (!input.schedule) return null;
  if (input.schedule.mode === 'rotation') return nextInRotation(input);
  return weeklySessions(input).find((s) => !doneOn(input, s.date, s.routine_id)) ?? null;
}
