import { statsContext, type ExerciseInfo, type StatsContext } from '@macrotracker/shared';
import { calendarMonth, heatLevel, monthGrid, shiftMonth, weekdayHeaders } from '../../src/history/calendar';
import {
  MAX_EXERCISES,
  MAX_SETS,
  canAddExercise,
  canAddSet,
  checkDraft,
  deleteWrites,
  finalize,
  isEdited,
  isRealDate,
  normalizeTime,
  pastPrs,
  pastTotals,
  retime,
  saveWrites,
  sessionOf,
  timesOf,
  type WallClock,
} from '../../src/history/edit';
import { dayLabel, feedCards, groupByWeek, monthLabel, newestFirst, weekLabel } from '../../src/history/feed';
import { groupWorkouts } from '../../src/workout/derive';
import * as ops from '../../src/workout/session';
import type { Session, WorkoutExerciseRow, WorkoutRow, WorkoutSetRow } from '../../src/workout/types';

/** The wall clock in UTC, so the tests don't depend on the machine's timezone. */
const utc: WallClock = {
  dateOf: (ms) => new Date(ms).toISOString().slice(0, 10),
  timeOf: (ms) => new Date(ms).toISOString().slice(11, 16),
  instant: (date, time) => Date.parse(`${date}T${time}:00.000Z`),
};

const info = (type: ExerciseInfo['type'] = 'weight_reps'): ExerciseInfo => ({
  title: 'x',
  type,
  primary_muscle: 'chest',
  secondary_muscles: [],
});
const ctx: StatsContext = statsContext({
  exercises: new Map([
    ['bench', info()],
    ['plank', info('duration')],
  ]),
});

let seq = 0;
const uuid = () => `id-${++seq}`;
const opCtx = { uuid, now: () => 0 };

/** A finished workout: `sets` is [weight, reps] per bench set (the first is a warm-up when `warmup`). */
function workout(
  id: string,
  date: string,
  sets: [number, number][],
  o: { warmup?: boolean; hour?: number; minutes?: number } = {},
): Session {
  const start = Date.parse(`${date}T${String(o.hour ?? 8).padStart(2, '0')}:00:00.000Z`);
  const w: WorkoutRow = {
    id,
    routine_id: null,
    schedule_slot: null,
    title: `Workout ${id}`,
    notes: null,
    started_at: new Date(start).toISOString(),
    ended_at: new Date(start + (o.minutes ?? 60) * 60_000).toISOString(),
    local_date: date,
  };
  const e: WorkoutExerciseRow = {
    id: `${id}-e`,
    workout_id: id,
    exercise_id: 'bench',
    exercise_title: 'Bench Press',
    substituted_for: null,
    position: 0,
    superset_group: null,
    notes: null,
  };
  const rows: WorkoutSetRow[] = sets.map(([kg, reps], i) => ({
    ...ops.emptySet(`${id}-s${i}`, e.id, i, o.warmup && i === 0 ? 'warmup' : 'normal'),
    weight_kg: kg,
    reps,
    completed_at: w.ended_at,
  }));
  return { workout: w, exercises: [e], sets: rows };
}

const logged = (...ss: Session[]) =>
  groupWorkouts(
    ss.map((s) => s.workout),
    ss.flatMap((s) => s.exercises),
    ss.flatMap((s) => s.sets),
  );
const past = (...ss: Session[]) => ({
  workouts: ss.map((s) => s.workout),
  exercises: ss.flatMap((s) => s.exercises),
  sets: ss.flatMap((s) => s.sets),
});

describe('the feed', () => {
  const a = workout('a', '2026-11-24', [[100, 5]]);
  const b = workout(
    'b',
    '2026-11-26',
    [
      [20, 10],
      [105, 5],
      [105, 5],
    ],
    { warmup: true, minutes: 75 },
  );
  const c = workout('c', '2026-12-01', [[100, 5]], { hour: 7 });
  const c2 = workout('c2', '2026-12-01', [[110, 3]], { hour: 18 });
  const open = workout('live', '2026-12-02', [[50, 5]]);
  const live: Session = { ...open, workout: { ...open.workout, ended_at: null } };

  it('lists finished workouts newest first, with totals and PR counts from the shared stats', () => {
    const cards = feedCards(logged(a, b, c, c2, live), ctx);
    expect(cards.map((x) => x.id)).toEqual(['c2', 'c', 'b', 'a']); // the live one isn't history
    const cb = cards.find((x) => x.id === 'b')!;
    expect(cb).toMatchObject({ duration_s: 75 * 60, volume_kg: 1050, sets: 2 }); // warm-ups never count
    expect(cb.prs).toBeGreaterThan(0); // heavier than a's
    expect(cards.find((x) => x.id === 'a')!.prs).toBe(0); // the first session is the baseline
    expect(cards.find((x) => x.id === 'c')!.prs).toBe(0); // lighter than b
    expect(cb.exercises).toEqual([{ title: 'Bench Press', sets: 3 }]);
  });

  it('orders by local date, then start, then id', () => {
    const rows = [
      { id: 'x', local_date: '2026-12-01', started_at: '2026-12-01T07:00:00Z' },
      { id: 'y', local_date: '2026-12-01', started_at: '2026-12-01T18:00:00Z' },
      { id: 'z', local_date: '2026-12-02', started_at: '2026-12-01T23:30:00Z' },
      { id: 'w', local_date: '2026-12-01', started_at: '2026-12-01T18:00:00Z' },
    ];
    expect(newestFirst(rows).map((r) => r.id)).toEqual(['z', 'y', 'w', 'x']);
  });

  it('groups by week (Monday or Sunday start), newest week first', () => {
    const cards = feedCards(logged(a, b, c, c2), ctx);
    const mon = groupByWeek(cards, 'mon', '2026-12-03');
    expect(mon.map((w) => [w.start, w.label, w.cards.map((x) => x.id)])).toEqual([
      ['2026-11-30', 'This week', ['c2', 'c']],
      ['2026-11-23', 'Last week', ['b', 'a']],
    ]);
    // Sunday weeks: Nov 29 – Dec 5 and Nov 22 – 28.
    expect(groupByWeek(cards, 'sun', '2026-12-20').map((w) => [w.start, w.label])).toEqual([
      ['2026-11-29', 'Nov 29 – Dec 5'],
      ['2026-11-22', 'Nov 22 – 28'],
    ]);
  });

  it('labels weeks, days and months', () => {
    expect(weekLabel('2025-12-29', '2026-03-01', 'mon')).toBe('Dec 29, 2025 – Jan 4, 2026');
    expect(weekLabel('2025-11-03', '2026-03-01', 'mon')).toBe('Nov 3 – 9, 2025');
    expect(weekLabel('2025-09-29', '2026-03-01', 'mon')).toBe('Sep 29 – Oct 5, 2025');
    expect(weekLabel('2026-02-09', '2026-03-01', 'mon')).toBe('Feb 9 – 15');
    expect(dayLabel('2026-12-01', '2026-12-03')).toBe('Tue, Dec 1');
    expect(dayLabel('2025-12-01', '2026-12-03')).toBe('Mon, Dec 1, 2025');
    expect(monthLabel('2026-02')).toBe('February 2026');
  });
});

describe('the calendar', () => {
  it('lays out whole weeks around the month', () => {
    const grid = monthGrid('2026-12', 'mon');
    expect(grid[0]![0]).toBe('2026-11-30');
    expect(grid.at(-1)!.at(-1)).toBe('2027-01-03');
    expect(grid.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid('2026-02', 'sun')[0]![0]).toBe('2026-02-01'); // Feb 1, 2026 is a Sunday
    expect(weekdayHeaders('sun')[0]).toBe('S');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-05', -17)).toBe('2024-12');
  });

  it('shades days by sets against the busiest, and counts the streak in weeks', () => {
    const ws = logged(
      workout('a', '2026-11-10', [[100, 5]]),
      workout('b', '2026-11-17', [[100, 5]]),
      workout('c', '2026-11-24', [[100, 5]]),
      workout('d', '2026-12-01', [
        [100, 5],
        [100, 5],
        [100, 5],
        [100, 5],
      ]),
      workout('e', '2026-12-03', [[100, 5]]),
      workout('f', '2026-12-03', [[100, 5]], { hour: 18 }),
    );
    const cal = calendarMonth(ws, ctx, '2026-12', 'mon', '2026-12-05');
    const cell = (d: string) => cal.weeks.flat().find((c) => c.date === d)!;
    expect(cell('2026-12-01')).toMatchObject({ level: 4, inMonth: true });
    expect(cell('2026-12-03')).toMatchObject({ level: 2, day: { workouts: 2, sets: 2 } });
    expect(cell('2026-12-02').level).toBe(0);
    expect(cell('2026-11-30')).toMatchObject({ inMonth: false });
    expect(cell('2026-12-05').isToday).toBe(true);
    expect(cal).toMatchObject({ trainedDays: 2, workouts: 3, streakWeeks: 4, longestStreakWeeks: 4 });
    // Last month, from today's view: the streak is still today's.
    expect(calendarMonth(ws, ctx, '2026-11', 'mon', '2026-12-05')).toMatchObject({
      trainedDays: 3,
      streakWeeks: 4,
    });
    expect(heatLevel(null, 10)).toBe(0);
    expect(
      heatLevel({ date: 'x', workouts: 1, workout_ids: [], duration_s: 0, volume_kg: 0, sets: 0 }, 0),
    ).toBe(1);
  });
});

describe('editing a past workout', () => {
  const a = workout('a', '2026-11-24', [[100, 5]]);
  const b = workout(
    'b',
    '2026-12-01',
    [
      [20, 10],
      [100, 5],
    ],
    { warmup: true },
  );

  it('finds a workout’s rows', () => {
    const s = sessionOf(past(a, b), 'b')!;
    expect(s.sets.map((x) => x.id)).toEqual(['b-s0', 'b-s1']);
    expect(sessionOf(past(a), 'nope')).toBeNull();
  });

  it('saves only what changed: values, a removed set, an added one', () => {
    let d = b;
    d = ops.applyWrites(d, ops.updateSet(d, 'b-s1', { weight_kg: 102.5 }));
    d = ops.applyWrites(d, ops.removeSet(d, 'b-s0').writes);
    d = ops.applyWrites(d, ops.addSet(d, 'b-e', opCtx));
    const added = d.sets.find((x) => !b.sets.some((y) => y.id === x.id))!;
    d = ops.applyWrites(d, ops.updateSet(d, added.id, { weight_kg: 100, reps: 4 }));
    const writes = saveWrites(b, d);
    expect(writes.map((w) => `${w.op} ${w.table} ${w.op === 'delete' ? w.id : w.row.id}`)).toEqual([
      'delete fit_workout_sets b-s0',
      'upsert fit_workout_sets b-s1',
      `upsert fit_workout_sets ${added.id}`,
    ]);
    const up = (id: string) => writes.find((w) => w.op === 'upsert' && w.row.id === id)!;
    expect(up('b-s1')).toMatchObject({ row: { position: 0, weight_kg: 102.5 } });
    // A set added to a finished workout counts as done at its end.
    expect(up(added.id)).toMatchObject({ row: { position: 1, completed_at: b.workout.ended_at } });
    expect(saveWrites(b, b)).toEqual([]);
  });

  it('drops new sets with nothing entered, then exercises left without sets', () => {
    let d = b;
    d = ops.applyWrites(d, ops.addSet(d, 'b-e', opCtx));
    d = ops.applyWrites(d, ops.addExercise(d, { id: 'plank', title: 'Plank' } as never, opCtx));
    const f = finalize(b, d);
    expect(f.exercises.map((e) => e.id)).toEqual(['b-e']);
    expect(f.sets.map((x) => x.id)).toEqual(['b-s0', 'b-s1']);
    expect(saveWrites(b, d)).toEqual([]);
    // Removing every set of a stored exercise removes the sets; the exercise goes only when removed.
    const gone = ops.applyWrites(b, [...ops.removeSet(b, 'b-s0').writes]);
    const none = ops.applyWrites(gone, ops.removeSet(gone, 'b-s1').writes);
    expect(saveWrites(b, none).map((w) => `${w.op} ${w.table}`)).toEqual([
      'delete fit_workout_sets',
      'delete fit_workout_sets',
    ]);
  });

  it('keeps a stored exercise with no sets; an untouched workout is not edited', () => {
    // As stored (an import, another phone): an exercise with no sets, a title with a trailing space.
    const empty: WorkoutExerciseRow = { ...b.exercises[0]!, id: 'b-e2', exercise_id: 'plank', position: 1 };
    const stored: Session = {
      ...b,
      workout: { ...b.workout, title: 'Push ' },
      exercises: [...b.exercises, empty],
    };
    expect(finalize(stored, stored)).toEqual(stored);
    expect(saveWrites(stored, stored)).toEqual([]);
    expect(isEdited(stored, stored)).toBe(false);
    // Only the title changes: the empty exercise stays.
    const renamed = { ...stored, workout: { ...stored.workout, title: 'Push B' } };
    expect(saveWrites(stored, renamed)).toEqual([
      { table: 'fit_workouts', op: 'upsert', row: { ...stored.workout, title: 'Push B' } },
    ]);
    expect(isEdited(stored, renamed)).toBe(true);
    // Stored positions with gaps don't make an opened workout look edited.
    const gaps: Session = { ...b, sets: b.sets.map((x, i) => ({ ...x, position: i * 2 })) };
    expect(isEdited(gaps, gaps)).toBe(false);
    // An added exercise left empty is not an edit.
    const added = ops.applyWrites(
      stored,
      ops.addExercise(stored, { id: 'curl', title: 'Curl' } as never, opCtx),
    );
    expect(isEdited(stored, added)).toBe(false);
  });

  it('a blank title keeps the old one; title and notes save', () => {
    const d = { ...b, workout: { ...b.workout, title: '  ', notes: 'felt strong' } };
    expect(saveWrites(b, d)).toEqual([
      { table: 'fit_workouts', op: 'upsert', row: { ...b.workout, notes: 'felt strong' } },
    ]);
  });

  it('changes the date and times; an end before the start is the next day', () => {
    expect(timesOf(b.workout, utc)).toEqual({ date: '2026-12-01', start: '08:00', end: '09:00' });
    const moved = retime(b.workout, { date: '2026-11-30', start: '7:30', end: '08:45' }, utc);
    expect(moved).toEqual({
      workout: {
        ...b.workout,
        local_date: '2026-11-30',
        started_at: '2026-11-30T07:30:00.000Z',
        ended_at: '2026-11-30T08:45:00.000Z',
      },
    });
    const late = retime(b.workout, { date: '2026-12-01', start: '23:30', end: '00:40' }, utc);
    expect(late).toMatchObject({
      workout: { ended_at: '2026-12-02T00:40:00.000Z', local_date: '2026-12-01' },
    });
    expect(retime(b.workout, { date: '2026-12-1', start: '08:00', end: '09:00' }, utc)).toHaveProperty(
      'error',
    );
    expect(retime(b.workout, { date: '2026-12-01', start: '25:00', end: '09:00' }, utc)).toHaveProperty(
      'error',
    );
    expect(normalizeTime('7:05')).toBe('07:05');
    expect(normalizeTime('7.05')).toBeNull();
  });

  it('refuses dates that don’t exist, with a message rather than a schema error', () => {
    const t = { start: '08:00', end: '09:00' };
    expect(retime(b.workout, { ...t, date: '2026-02-30' }, utc)).toEqual({
      error: 'That date does not exist.',
    });
    expect(retime(b.workout, { ...t, date: '2026-13-01' }, utc)).toEqual({
      error: 'That date does not exist.',
    });
    expect(retime(b.workout, { ...t, date: '2026-04-31' }, utc)).toEqual({
      error: 'That date does not exist.',
    });
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(isRealDate('2026-02-29')).toBe(false);
    expect(retime(b.workout, { ...t, date: '2026-02-28' }, utc)).toHaveProperty('workout');
  });

  it('an end edited after a timezone change is on the start’s day by the phone’s clock', () => {
    // Logged in UTC just after midnight; the phone is now on UTC-5, where it started the evening before.
    const minus5: WallClock = {
      dateOf: (ms) => new Date(ms - 5 * 3600_000).toISOString().slice(0, 10),
      timeOf: (ms) => new Date(ms - 5 * 3600_000).toISOString().slice(11, 16),
      instant: (date, time) => Date.parse(`${date}T${time}:00.000Z`) + 5 * 3600_000,
    };
    const w: WorkoutRow = {
      ...b.workout,
      started_at: '2026-12-01T00:30:00.000Z',
      ended_at: '2026-12-01T01:30:00.000Z',
      local_date: '2026-12-01',
    };
    const shown = timesOf(w, minus5);
    expect(shown).toEqual({ date: '2026-12-01', start: '19:30', end: '20:30' });
    expect(retime(w, { ...shown, end: '21:00' }, minus5)).toEqual({
      workout: { ...w, ended_at: '2026-12-01T02:00:00.000Z' },
    });
    // Before the start: past midnight, the next day from the start's.
    expect(retime(w, { ...shown, end: '00:15' }, minus5)).toEqual({
      workout: { ...w, ended_at: '2026-12-01T05:15:00.000Z' },
    });
    // Untouched: as stored.
    expect(retime(w, shown, minus5)).toEqual({ workout: w });
  });

  it('keeps stored instants to the millisecond when the fields are untouched', () => {
    const w = { ...b.workout, started_at: '2026-12-01T08:00:12.345Z', ended_at: '2026-12-01T09:00:59.999Z' };
    expect(retime(w, timesOf(w, utc), utc)).toEqual({ workout: w });
    // Changing only the end keeps the start's seconds.
    expect(retime(w, { ...timesOf(w, utc), end: '09:30' }, utc)).toEqual({
      workout: { ...w, ended_at: '2026-12-01T09:30:00.000Z' },
    });
  });

  it('enforces the server’s nested limits: 30 exercises of 20 sets', () => {
    let d = b;
    for (let i = 0; i < MAX_SETS - 2; i++) d = ops.applyWrites(d, ops.addSet(d, 'b-e', opCtx));
    expect(ops.setsOf(d, 'b-e')).toHaveLength(MAX_SETS);
    expect(canAddSet(d, 'b-e')).toBe(false);
    expect(checkDraft(d)).toBeNull();
    d = ops.applyWrites(d, ops.addSet(d, 'b-e', opCtx));
    expect(checkDraft(d)).toMatch(/more than 20 sets/);
    let e = b;
    for (let i = 0; i < MAX_EXERCISES - 1; i++)
      e = ops.applyWrites(e, ops.addExercise(e, { id: 'bench', title: 'Bench' } as never, opCtx));
    expect(canAddExercise(e)).toBe(false);
    e = ops.applyWrites(e, ops.addExercise(e, { id: 'bench', title: 'Bench' } as never, opCtx));
    expect(checkDraft(e)).toMatch(/at most 30 exercises/);
  });

  it('records follow the edit: in this workout and the ones after it', () => {
    const c = workout('c', '2026-12-08', [[102.5, 5]]);
    const history = logged(a, b, c);
    expect(pastPrs(b, history, ctx).list).toEqual([]); // 100 × 5 ties a
    const heavier = ops.applyWrites(b, ops.updateSet(b, 'b-s1', { weight_kg: 105 }));
    const prs = pastPrs(heavier, history, ctx);
    expect(prs.bySet.get('b-s1')).toEqual(expect.arrayContaining(['heaviest', 'e1rm']));
    expect(prs.byExercise.get('b-e')).toEqual(['session_volume']);
    // c's 102.5 was a PR over b's 100; after the edit, b's 105 holds it.
    const before = feedCards(history, ctx).find((x) => x.id === 'c')!.prs;
    const after = feedCards(logged(a, heavier, c), ctx).find((x) => x.id === 'c')!.prs;
    expect(before).toBeGreaterThan(0);
    expect(after).toBeLessThan(before);
    expect(pastTotals(heavier, ctx)).toMatchObject({ volume_kg: 525, sets: 1, duration_s: 3600 });
  });

  it('deletes sets, exercises and the workout', () => {
    expect(deleteWrites(b)).toEqual([
      { table: 'fit_workout_sets', op: 'delete', id: 'b-s0' },
      { table: 'fit_workout_sets', op: 'delete', id: 'b-s1' },
      { table: 'fit_workout_exercises', op: 'delete', id: 'b-e' },
      { table: 'fit_workouts', op: 'delete', id: 'b' },
    ]);
  });
});
