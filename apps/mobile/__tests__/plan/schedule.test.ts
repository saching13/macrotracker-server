import { fitnessRowRule } from '@macrotracker/shared';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone } from '../../test/workout';
import {
  type ScheduleWorkout,
  dayLabel,
  moveChoices,
  moveWrites,
  orderedMoves,
  planToday,
  putBackDay,
  undoMoveWrites,
} from '../../src/routines/planned';
import * as se from '../../src/routines/schedule-editor';
import { activeSchedule } from '../../src/workout/live';
import type { RoutineRow, ScheduleMoveRow, ScheduleRow } from '../../src/workout/types';

/*
 * The schedule on the phone: what's due today (weekly or rotation, moves
 * applied), moving a session, and the editor's rules.
 * 2026-12-01 is a Tuesday.
 */

const routine = (id: string, title: string): RoutineRow => ({
  id,
  folder_id: null,
  title,
  notes: null,
  position: 0,
});
const routines = [routine('push', 'Push'), routine('pull', 'Pull'), routine('legs', 'Legs')];

const weekly = (slots: ScheduleRow['slots']): ScheduleRow => ({
  id: 'sched',
  mode: 'weekly',
  week_start: 'mon',
  slots,
  active: true,
});
const rotation = (order: (string | null)[]): ScheduleRow => ({
  id: 'sched',
  mode: 'rotation',
  week_start: 'mon',
  slots: order.map((routine_id, slot) => ({ slot, routine_id })),
  active: true,
});
const done = (
  local_date: string,
  routine_id: string,
  schedule_slot: string | null = null,
): ScheduleWorkout => ({
  local_date,
  started_at: `${local_date}T08:00:00.000Z`,
  routine_id,
  schedule_slot,
});
const move = (id: string, from_date: string, to_date: string): ScheduleMoveRow => ({
  id,
  from_date,
  to_date,
});
const TUE = '2026-12-01';

describe('planToday', () => {
  const week = weekly([
    { slot: 2, routine_id: 'push' }, // Tue
    { slot: 4, routine_id: 'pull' }, // Thu
    { slot: 6, routine_id: 'legs' }, // Sat
  ]);

  it('is null without a schedule', () => {
    expect(planToday({ schedule: null, moves: [], routines, workouts: [], today: TUE })).toBeNull();
  });

  it('weekly: today’s slot is due today', () => {
    expect(planToday({ schedule: week, moves: [], routines, workouts: [], today: TUE })).toEqual({
      today: { date: TUE, slot: 2, routine_id: 'push', moved_from: null, due: TUE },
      next: null,
      doneToday: false,
    });
  });

  it('weekly, rest day: when the next session is due', () => {
    expect(planToday({ schedule: week, moves: [], routines, workouts: [], today: '2026-12-02' })).toEqual({
      today: null,
      next: { date: '2026-12-03', slot: 4, routine_id: 'pull', moved_from: null, due: '2026-12-03' },
      doneToday: false,
    });
  });

  it('weekly: once today’s session is started it’s done for today', () => {
    const p = planToday({ schedule: week, moves: [], routines, workouts: [done(TUE, 'push')], today: TUE });
    expect(p).toMatchObject({
      today: null,
      doneToday: true,
      next: { date: '2026-12-03', routine_id: 'pull' },
    });
  });

  it('weekly: a slot whose routine was deleted is a rest day', () => {
    const p = planToday({ schedule: week, moves: [], routines: routines.slice(1), workouts: [], today: TUE });
    expect(p).toMatchObject({ today: null, next: { date: '2026-12-03', routine_id: 'pull' } });
  });

  it('rotation: the slot after the last one done, by its schedule_slot', () => {
    const rot = rotation(['push', null, 'pull', 'push']);
    // Push was done as slot 3 (the second push) yesterday: the rotation wraps to slot 0, due today.
    const p = planToday({
      schedule: rot,
      moves: [],
      routines,
      workouts: [done('2026-11-30', 'push', '3')],
      today: TUE,
    });
    expect(p).toMatchObject({ today: { date: TUE, slot: 0, routine_id: 'push' } });
    // Done as slot 0 instead: a rest day today, Pull tomorrow.
    const q = planToday({
      schedule: rot,
      moves: [],
      routines,
      workouts: [done('2026-11-30', 'push', '0')],
      today: TUE,
    });
    expect(q).toEqual({
      today: null,
      next: { date: '2026-12-02', slot: 2, routine_id: 'pull', moved_from: null, due: '2026-12-02' },
      doneToday: false,
    });
  });

  it('a move puts the session on another day without changing the plan', () => {
    const moved = planToday({
      schedule: week,
      moves: [move('m', TUE, '2026-12-02')],
      routines,
      workouts: [],
      today: TUE,
    });
    expect(moved).toMatchObject({
      today: null,
      next: { date: '2026-12-02', routine_id: 'push', moved_from: TUE },
    });
    // The next day it's due there; Thursday's session is still on Thursday.
    const wed = planToday({
      schedule: week,
      moves: [move('m', TUE, '2026-12-02')],
      routines,
      workouts: [],
      today: '2026-12-02',
    });
    expect(wed?.today).toEqual({
      date: '2026-12-02',
      slot: 2,
      routine_id: 'push',
      moved_from: TUE,
      due: TUE,
    });
  });

  it('the last move for a day wins, by when it changed', () => {
    const a = move('a', TUE, '2026-12-05');
    const b = move('b', TUE, '2026-12-02');
    const stamps = new Map([
      ['a', '2026-11-30T10:00:00.000Z'],
      ['b', '2026-11-30T09:00:00.000Z'],
    ]);
    expect(orderedMoves([a, b], stamps).map((m) => m.id)).toEqual(['b', 'a']);
    const p = planToday({
      schedule: week,
      moves: [a, b],
      moveStamps: stamps,
      routines,
      workouts: [],
      today: TUE,
    });
    expect(p?.next).toMatchObject({ date: '2026-12-03', routine_id: 'pull' });
    expect(
      planToday({
        schedule: week,
        moves: [a, b],
        moveStamps: stamps,
        routines,
        workouts: [],
        today: '2026-12-05',
      })?.today,
    ).toMatchObject({
      routine_id: 'push',
      moved_from: TUE,
    });
  });
});

describe('moving a session', () => {
  const session = { date: TUE, slot: 2, routine_id: 'push', moved_from: null, due: TUE };
  let n = 0;
  const id = () => `new${++n}`;

  it('writes one move keyed by the day it was planned for; again replaces it; back home removes it', () => {
    expect(moveWrites(session, '2026-12-03', [], TUE, id)).toEqual([
      {
        table: 'fit_schedule_moves',
        op: 'upsert',
        row: { id: 'new1', from_date: TUE, to_date: '2026-12-03' },
      },
    ]);
    const moves = [move('m1', TUE, '2026-12-03'), move('m2', TUE, '2026-12-04')];
    const movedSession = { ...session, date: '2026-12-03', moved_from: TUE };
    expect(moveWrites(movedSession, '2026-12-05', moves, TUE, id)).toEqual([
      { table: 'fit_schedule_moves', op: 'upsert', row: { id: 'm1', from_date: TUE, to_date: '2026-12-05' } },
      { table: 'fit_schedule_moves', op: 'delete', id: 'm2' },
    ]);
    expect(moveWrites(movedSession, TUE, moves, TUE, id)).toEqual([
      { table: 'fit_schedule_moves', op: 'delete', id: 'm1' },
      { table: 'fit_schedule_moves', op: 'delete', id: 'm2' },
    ]);
    expect(undoMoveWrites(movedSession, moves)).toHaveLength(2);
    expect(undoMoveWrites(session, moves)).toEqual([]);
  });

  it('an overdue rotation session is moved by its due day, so the move holds the next day', () => {
    // Push done Sunday: Pull was due Monday 11-30. On Wednesday it's overdue (shown today); move it to Friday.
    const rot = rotation(['push', 'pull']);
    const base = { schedule: rot, routines, workouts: [done('2026-11-29', 'push')] };
    const wed = planToday({ ...base, moves: [], today: '2026-12-02' });
    expect(wed?.today).toEqual({
      date: '2026-12-02',
      slot: 1,
      routine_id: 'pull',
      moved_from: null,
      due: '2026-11-30',
    });
    const writes = moveWrites(wed!.today!, '2026-12-04', [], '2026-12-02', () => 'mv');
    expect(writes).toEqual([
      {
        table: 'fit_schedule_moves',
        op: 'upsert',
        row: { id: 'mv', from_date: '2026-11-30', to_date: '2026-12-04' },
      },
    ]);
    // Thursday: still on Friday.
    const moves = [move('mv', '2026-11-30', '2026-12-04')];
    expect(planToday({ ...base, moves, today: '2026-12-03' })).toEqual({
      today: null,
      next: { date: '2026-12-04', slot: 1, routine_id: 'pull', moved_from: '2026-11-30', due: '2026-11-30' },
      doneToday: false,
    });
    // Moving it again replaces that move.
    const fri = planToday({ ...base, moves, today: '2026-12-03' })!.next!;
    expect(moveWrites(fri, '2026-12-05', moves, '2026-12-03', () => 'x')).toEqual([
      {
        table: 'fit_schedule_moves',
        op: 'upsert',
        row: { id: 'mv', from_date: '2026-11-30', to_date: '2026-12-05' },
      },
    ]);
  });

  it('puts a session back only where it can go: not into the past', () => {
    const moved = (moved_from: string) => ({ ...session, date: '2026-12-04', moved_from, due: moved_from });
    // Weekly: planned for yesterday, putting it back would drop it; for tomorrow, it goes back there.
    expect(putBackDay(moved('2026-11-30'), 'weekly', TUE)).toBeNull();
    expect(putBackDay(moved(TUE), 'weekly', TUE)).toBe(TUE);
    expect(putBackDay(moved('2026-12-02'), 'weekly', TUE)).toBe('2026-12-02');
    // Rotation: an overdue session goes back to today, where it shows.
    expect(putBackDay(moved('2026-11-28'), 'rotation', TUE)).toBe(TUE);
    expect(putBackDay(moved('2026-12-02'), 'rotation', TUE)).toBe('2026-12-02');
    expect(putBackDay(session, 'weekly', TUE)).toBeNull();
  });

  it('never to a day before today', () => {
    expect(() => moveWrites(session, '2026-11-30', [], TUE, id)).toThrow('today or later');
  });

  it('offers the next week of days but the one it’s on, labeled', () => {
    expect(moveChoices(session, TUE)).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
    ]);
    expect(['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => dayLabel(d, TUE))).toEqual([
      'Today',
      'Tomorrow',
      'Thu, Dec 3',
    ]);
  });
});

describe('the schedule editor', () => {
  it('starts from the schedule in use, else a new weekly one', () => {
    const d = se.draftFrom(null, 'new');
    expect(d).toMatchObject({ id: 'new', mode: 'weekly', week_start: 'mon', active: true, rotation: [] });
    const w = se.draftFrom(weekly([{ slot: 3, routine_id: 'push' }]), 'unused');
    expect(w.id).toBe('sched');
    expect(w.weekly[3]).toBe('push');
    const r = se.draftFrom(rotation(['push', null, 'pull']), 'unused');
    expect(r.rotation).toEqual(['push', null, 'pull']);
  });

  it('weekly: one routine or rest per ISO weekday; only days with a routine are saved', () => {
    let d = se.draftFrom(null, 'new');
    d = se.setWeekday(d, 1, 'push');
    d = se.setWeekday(d, 7, 'legs');
    d = se.setWeekday(d, 1, null);
    d = se.setWeekday(d, 3, 'pull');
    expect(se.slotsOf(d)).toEqual([
      { slot: 3, routine_id: 'pull' },
      { slot: 7, routine_id: 'legs' },
    ]);
    expect(() => se.setWeekday(d, 8, 'push')).toThrow(RangeError);
    expect(() => se.setWeekday(d, 0, 'push')).toThrow(RangeError);
    expect(se.weekdayOrder('sun')).toEqual([7, 1, 2, 3, 4, 5, 6]);
    // Every saved weekly row passes the shared rule the server applies.
    for (const s of se.slotsOf(d))
      expect(fitnessRowRule('fit_schedule', { mode: 'weekly', slots: [s] })).toBeNull();
  });

  it('rotation: add, change, reorder and remove days; rest days are kept', () => {
    let d = se.setMode(se.draftFrom(null, 'new'), 'rotation');
    d = se.addRotationDay(d, 'push');
    d = se.addRotationDay(d, null);
    d = se.addRotationDay(d, 'pull');
    d = se.moveRotationDay(d, 2, -1);
    expect(d.rotation).toEqual(['push', 'pull', null]);
    expect(se.moveRotationDay(d, 0, -1)).toBe(d);
    d = se.setRotationDay(d, 2, 'legs');
    d = se.removeRotationDay(d, 0);
    expect(se.slotsOf(d)).toEqual([
      { slot: 0, routine_id: 'pull' },
      { slot: 1, routine_id: 'legs' },
    ]);
  });

  it('keeps both modes while editing', () => {
    let d = se.setWeekday(se.draftFrom(null, 'new'), 2, 'push');
    d = se.addRotationDay(se.setMode(d, 'rotation'), 'legs');
    d = se.setMode(d, 'weekly');
    expect(se.slotsOf(d)).toEqual([{ slot: 2, routine_id: 'push' }]);
  });

  it('refuses an empty schedule in use and a deleted routine', () => {
    const d = se.draftFrom(null, 'new');
    expect(se.draftProblem(d, routines)).toBe('Pick a routine for at least one day.');
    expect(se.draftProblem(se.setActive(d, false), routines)).toBeNull();
    expect(() => se.scheduleWrites(se.setWeekday(d, 1, 'gone'), [], routines)).toThrow('was deleted');
    expect(se.draftProblem(se.setMode(d, 'rotation'), routines)).toBe('Add a day with a routine.');
  });

  it('saves its row and switches any other schedule off', () => {
    const other = { ...rotation(['pull']), id: 'old' };
    const d = se.setWeekStart(se.setWeekday(se.draftFrom(null, 'new'), 5, 'push'), 'sun');
    expect(se.scheduleWrites(d, [other], routines)).toEqual([
      {
        table: 'fit_schedule',
        op: 'upsert',
        row: {
          id: 'new',
          mode: 'weekly',
          week_start: 'sun',
          slots: [{ slot: 5, routine_id: 'push' }],
          active: true,
        },
      },
      { table: 'fit_schedule', op: 'upsert', row: { ...other, active: false } },
    ]);
    // Switching it off leaves the others alone.
    expect(se.scheduleWrites(se.setActive(d, false), [other], routines)).toHaveLength(1);
  });

  it('edits the active schedule, else the one switched off most recently', () => {
    const a = { ...weekly([]), id: 'a', active: false };
    const b = { ...weekly([]), id: 'b', active: false };
    const stamps = new Map([
      ['a', '2026-11-30T10:00:00.000Z'],
      ['b', '2026-11-29T10:00:00.000Z'],
    ]);
    expect(se.scheduleToEdit(null, [a, b], stamps)?.id).toBe('a');
    expect(se.scheduleToEdit(b, [a, b], stamps)?.id).toBe('b');
    expect(se.scheduleToEdit(null, [])).toBeNull();
  });

  it('two active schedules (two offline phones): the most recently changed one is in use', () => {
    const a = { ...weekly([]), id: 'a' };
    const b = { ...weekly([]), id: 'b' };
    expect(
      activeSchedule(
        [a, b],
        new Map([
          ['a', '2026-11-30T10:00:00.000Z'],
          ['b', '2026-11-29T10:00:00.000Z'],
        ]),
      )?.id,
    ).toBe('a');
    expect(activeSchedule([a, b])?.id).toBe('b');
  });
});

describe('on the phone', () => {
  it('saving a schedule, starting today’s session with its slot, and moving the next', async () => {
    const p = await workoutPhone(new ManualClock(), { localDate: TUE });
    await p.seed(libraryAndRoutine());
    await p.live.load();
    let d = se.setMode(se.draftFrom(null, 'sched'), 'rotation');
    d = se.addRotationDay(d, IDS.routine);
    d = se.addRotationDay(d, null);
    await p.live.save(se.scheduleWrites(d, p.live.getSnapshot().schedules, p.live.getSnapshot().routines));
    const snap = () => p.live.getSnapshot();
    expect(snap().schedule).toMatchObject({ id: 'sched', mode: 'rotation', active: true });
    const plan = () =>
      planToday({
        schedule: snap().schedule,
        moves: snap().scheduleMoves,
        moveStamps: snap().stamps.fit_schedule_moves,
        routines: snap().routines,
        workouts: [...snap().past.workouts, ...(snap().session ? [snap().session!.workout] : [])],
        today: TUE,
      });
    const today = plan()!.today!;
    expect(today).toMatchObject({ routine_id: IDS.routine, slot: 0 });
    await p.live.startRoutine(today.routine_id, { slot: today.slot });
    expect(snap().session!.workout.schedule_slot).toBe('0');
    // Started: the rotation moves on (a rest day, then Push A again on Thursday).
    expect(plan()).toMatchObject({ today: null, next: { date: '2026-12-03', slot: 0 } });
    await p.live.save(moveWrites(plan()!.next!, '2026-12-04', snap().scheduleMoves, TUE, () => 'mv'));
    expect(snap().scheduleMoves).toEqual([{ id: 'mv', from_date: '2026-12-03', to_date: '2026-12-04' }]);
    expect(plan()!.next).toMatchObject({ date: '2026-12-04', moved_from: '2026-12-03' });
    expect(snap().stamps.fit_schedule_moves.get('mv')).toBeTruthy();
  });
});
