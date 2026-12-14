import { type ScheduleSlot, type WeekStart, fitnessRowSchemas, putScheduleBody } from '@macrotracker/shared';
import type { LocalWrite } from '../sync/types';
import type { RoutineRow, ScheduleRow } from '../workout/types';

/*
 * The schedule editor's draft and its writes: a weekly plan (a routine or
 * rest on each ISO weekday) or a rotation (A/B/C… days in order, rest days
 * included), the week start, and whether it's on. Both modes are kept while
 * editing, so switching back and forth loses nothing; saving writes the one
 * chosen as the `fit_schedule` row (through LiveWorkout.save), checked by the
 * shared rules (`putScheduleBody`: weekly slots are ISO weekdays 1–7).
 */

/** The most days a rotation can hold (the row allows 64 slots). */
export const MAX_ROTATION_DAYS = 64;

export interface ScheduleDraft {
  id: string;
  mode: ScheduleRow['mode'];
  week_start: WeekStart;
  active: boolean;
  /** Index 1–7 (ISO weekday, 1 = Monday) → routine id, or null for rest. Index 0 is unused. */
  weekly: (string | null)[];
  /** Day 1, 2, … in order → routine id, or null for a rest day. */
  rotation: (string | null)[];
}

const emptyWeek = () => Array.from({ length: 8 }, () => null as string | null);

/**
 * The draft for the schedule being edited: the active one, else the most
 * recent one switched off, else a new weekly plan.
 */
export function draftFrom(schedule: ScheduleRow | null, newId: string): ScheduleDraft {
  if (!schedule) {
    return { id: newId, mode: 'weekly', week_start: 'mon', active: true, weekly: emptyWeek(), rotation: [] };
  }
  const slots = [...schedule.slots].sort((a, b) => a.slot - b.slot);
  const weekly = emptyWeek();
  const rotation: (string | null)[] = [];
  if (schedule.mode === 'weekly') {
    for (const s of slots) if (s.slot >= 1 && s.slot <= 7) weekly[s.slot] = s.routine_id;
  } else {
    for (const s of slots) rotation.push(s.routine_id);
  }
  return {
    id: schedule.id,
    mode: schedule.mode,
    week_start: schedule.week_start,
    active: schedule.active,
    weekly,
    rotation,
  };
}

/** The weekdays in the order the week shows them. */
export const weekdayOrder = (weekStart: WeekStart): number[] =>
  weekStart === 'sun' ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];

export const setMode = (d: ScheduleDraft, mode: ScheduleDraft['mode']): ScheduleDraft => ({ ...d, mode });
export const setWeekStart = (d: ScheduleDraft, week_start: WeekStart): ScheduleDraft => ({
  ...d,
  week_start,
});
export const setActive = (d: ScheduleDraft, active: boolean): ScheduleDraft => ({ ...d, active });

export function setWeekday(d: ScheduleDraft, weekday: number, routineId: string | null): ScheduleDraft {
  if (weekday < 1 || weekday > 7) throw new RangeError('A weekday is 1 (Monday) to 7 (Sunday)');
  const weekly = [...d.weekly];
  weekly[weekday] = routineId;
  return { ...d, weekly };
}

export function addRotationDay(d: ScheduleDraft, routineId: string | null): ScheduleDraft {
  if (d.rotation.length >= MAX_ROTATION_DAYS) return d;
  return { ...d, rotation: [...d.rotation, routineId] };
}

export function setRotationDay(d: ScheduleDraft, index: number, routineId: string | null): ScheduleDraft {
  if (index < 0 || index >= d.rotation.length) return d;
  return { ...d, rotation: d.rotation.map((r, i) => (i === index ? routineId : r)) };
}

export function removeRotationDay(d: ScheduleDraft, index: number): ScheduleDraft {
  return { ...d, rotation: d.rotation.filter((_, i) => i !== index) };
}

export function moveRotationDay(d: ScheduleDraft, index: number, by: -1 | 1): ScheduleDraft {
  const to = index + by;
  if (index < 0 || index >= d.rotation.length || to < 0 || to >= d.rotation.length) return d;
  const rotation = [...d.rotation];
  [rotation[index], rotation[to]] = [rotation[to]!, rotation[index]!];
  return { ...d, rotation };
}

/** The slots the chosen mode saves: weekly, the days with a routine; rotation, every day in order. */
export function slotsOf(d: ScheduleDraft): ScheduleSlot[] {
  if (d.mode === 'weekly') {
    return [1, 2, 3, 4, 5, 6, 7].flatMap((day) => {
      const r = d.weekly[day] ?? null;
      return r === null ? [] : [{ slot: day, routine_id: r }];
    });
  }
  return d.rotation.map((routine_id, slot) => ({ slot, routine_id }));
}

/** Why the draft can't be saved, or null. */
export function draftProblem(d: ScheduleDraft, routines: readonly RoutineRow[]): string | null {
  const slots = slotsOf(d);
  const known = new Set(routines.map((r) => r.id));
  if (slots.some((s) => s.routine_id !== null && !known.has(s.routine_id))) {
    return 'A routine in the schedule was deleted; pick another or rest.';
  }
  if (d.active && !slots.some((s) => s.routine_id !== null)) {
    return d.mode === 'weekly' ? 'Pick a routine for at least one day.' : 'Add a day with a routine.';
  }
  const shared = putScheduleBody.safeParse({ id: d.id, mode: d.mode, week_start: d.week_start, slots });
  if (!shared.success) return shared.error.issues[0]?.message ?? 'This schedule is not valid';
  return null;
}

/**
 * Saves the draft: its row, and when it's on, every other active schedule
 * switched off (one schedule is in use at a time, as `PUT schedule` does).
 * Throws with the reason when the draft can't be saved.
 */
export function scheduleWrites(
  d: ScheduleDraft,
  schedules: readonly ScheduleRow[],
  routines: readonly RoutineRow[],
): LocalWrite[] {
  const problem = draftProblem(d, routines);
  if (problem) throw new Error(problem);
  const row: ScheduleRow = fitnessRowSchemas.fit_schedule.parse({
    id: d.id,
    mode: d.mode,
    week_start: d.week_start,
    slots: slotsOf(d),
    active: d.active,
  });
  return [
    { table: 'fit_schedule', op: 'upsert', row: { ...row } },
    ...(d.active
      ? schedules
          .filter((s) => s.id !== d.id && s.active)
          .map((s): LocalWrite => ({ table: 'fit_schedule', op: 'upsert', row: { ...s, active: false } }))
      : []),
  ];
}

/** The schedule to edit: the active one, else the most recent one that's off (`newest` by stamp, then id). */
export function scheduleToEdit(
  active: ScheduleRow | null,
  schedules: readonly ScheduleRow[],
  changedAt: ReadonlyMap<string, string> = new Map(),
): ScheduleRow | null {
  if (active) return active;
  const at = (r: ScheduleRow) => changedAt.get(r.id) ?? '';
  return (
    [...schedules].sort((a, b) => (at(a) !== at(b) ? (at(a) < at(b) ? 1 : -1) : a.id < b.id ? 1 : -1))[0] ??
    null
  );
}
