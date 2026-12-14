import { randomUUID } from 'node:crypto';
import { InvalidRowError } from '../../src/sync/types';
import { type WallClock, retime, saveWrites, sessionOf } from '../../src/history/edit';
import { feedCards } from '../../src/history/feed';
import * as ed from '../../src/routines/editor';
import { deleteFolder, newFolder } from '../../src/routines/list';
import { libraryContext } from '../../src/workout/derive';
import * as ops from '../../src/workout/session';
import { FakeServer } from '../../test/fake-server';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';

const utc: WallClock = {
  dateOf: (ms) => new Date(ms).toISOString().slice(0, 10),
  timeOf: (ms) => new Date(ms).toISOString().slice(11, 16),
  instant: (date, time) => Date.parse(`${date}T${time}:00.000Z`),
};
const opCtx = { uuid: randomUUID, now: () => 0 };

async function twoPhones() {
  const clock = new ManualClock();
  const server = new FakeServer({ now: clock.now });
  const a = await workoutPhone(clock, { server });
  await a.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
  expect(await a.engine!.sync()).toMatchObject({ phase: 'idle', pending: 0 });
  await a.live.load();
  const b = await workoutPhone(clock, { server });
  await b.engine!.sync();
  await b.live.load();
  return { clock, server, a, b };
}

const workoutRows = async (p: WorkoutPhone, id: string) => {
  await p.live.load();
  return sessionOf(p.live.getSnapshot().past, id);
};

describe('editing a past workout offline reaches the other phone', () => {
  it('values, sets, title and times edited in airplane mode, killed, then synced', async () => {
    const { clock, server, a: first, b } = await twoPhones();
    let a = first;
    a.transport!.fault = () => 'offline';

    const original = sessionOf(a.live.getSnapshot().past, 'old-w')!;
    expect(original.sets).toHaveLength(4);
    let d = original;
    d = ops.applyWrites(d, ops.updateSet(d, 'old-s1', { weight_kg: 102.5 }));
    d = ops.applyWrites(d, ops.removeSet(d, 'old-s3').writes);
    d = ops.applyWrites(d, ops.addSet(d, 'old-we', opCtx));
    const added = d.sets.find((x) => !original.sets.some((y) => y.id === x.id))!;
    d = ops.applyWrites(d, ops.updateSet(d, added.id, { weight_kg: 95, reps: 6 }));
    const moved = retime(d.workout, { date: '2026-11-23', start: '18:00', end: '19:10' }, utc);
    if (!('workout' in moved)) throw new Error(moved.error);
    d = { ...d, workout: { ...moved.workout, title: 'Push A (fixed)', notes: 'Wrong day before' } };
    await a.live.save(saveWrites(original, d));
    expect(await a.engine!.sync()).toMatchObject({ phase: 'offline', pending: 4 });

    // Killed before the connection comes back: the edit is on disk and in the outbox.
    a = await workoutPhone(clock, { bytes: a.kill(), server });
    const local = (await workoutRows(a, 'old-w'))!;
    expect(local.workout).toMatchObject({ title: 'Push A (fixed)', local_date: '2026-11-23' });

    expect(await a.engine!.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    expect(await b.engine!.sync()).toMatchObject({ phase: 'idle', rejected: 0 });
    const there = (await workoutRows(b, 'old-w'))!;
    expect(there.workout).toEqual(local.workout);
    expect(there.workout).toMatchObject({
      started_at: '2026-11-23T18:00:00.000Z',
      ended_at: '2026-11-23T19:10:00.000Z',
      notes: 'Wrong day before',
    });
    const sets = ops.setsOf(there, 'old-we').map((x) => [x.type, x.weight_kg, x.reps]);
    expect(sets).toEqual([
      ['warmup', 20, 10],
      ['normal', 102.5, 5],
      ['normal', 100, 5],
      ['normal', 95, 6],
    ]);
    expect(ops.setsOf(there, 'old-we').every((x) => x.completed_at !== null)).toBe(true);
    // The stats there are derived from the edited rows.
    const snap = b.live.getSnapshot();
    const card = feedCards(snap.history, libraryContext(snap.library)).find((c) => c.id === 'old-w')!;
    expect(card).toMatchObject({
      title: 'Push A (fixed)',
      local_date: '2026-11-23',
      sets: 3,
      volume_kg: 1582.5,
    });
  });

  it('a workout deleted on one phone is gone from the other', async () => {
    const { a, b } = await twoPhones();
    const s = sessionOf(a.live.getSnapshot().past, 'old-w')!;
    await a.live.save([
      ...s.sets.map((x) => ({ table: 'fit_workout_sets' as const, op: 'delete' as const, id: x.id })),
      ...s.exercises.map((e) => ({
        table: 'fit_workout_exercises' as const,
        op: 'delete' as const,
        id: e.id,
      })),
      { table: 'fit_workouts', op: 'delete', id: 'old-w' },
    ]);
    await a.engine!.sync();
    await b.engine!.sync();
    expect(await workoutRows(b, 'old-w')).toBeNull();
    expect(await b.rows('fit_workout_sets')).toEqual([]);
  });
});

describe('routines and folders offline', () => {
  it('a routine saved from a workout, edited, and a deleted folder reach the other phone', async () => {
    const { a, b } = await twoPhones();
    a.transport!.fault = () => 'offline';
    const snap = a.live.getSnapshot();
    // A folder holding the existing routine.
    await a.live.save(newFolder(snap.folders, 'folder-1', 'Upper'));
    const routine = snap.routines.find((r) => r.id === IDS.routine)!;
    await a.live.save([{ table: 'fit_routines', op: 'upsert', row: { ...routine, folder_id: 'folder-1' } }]);

    // Save as routine, then edit it: a superset, a backup, a rep range, a progression rule.
    const s = sessionOf(a.live.getSnapshot().past, 'old-w')!;
    let d = ed.routineFromWorkout(s, { id: 'routine-new', position: 1 }, randomUUID);
    await a.live.save(ed.saveRoutineWrites(null, d));
    const stored = ed.loadRoutine(a.live.getSnapshot(), 'routine-new')!;
    d = ed.addExercise(stored, { id: IDS.row }, randomUUID);
    const [bench, row] = ed.exercisesIn(d);
    d = ed.toggleSuperset(d, bench!.id);
    d = ed.addAlternate(d, bench!.id, IDS.incline);
    d = ed.updateSet(d, ed.setsIn(d, row!.id)[0]!.id, { reps_min: 8, reps_max: 12, weight_kg: 60 });
    d = ed.patchExercise(d, bench!.id, {
      progression: ed.defaultProgression('linear', 'kg'),
      rest_seconds: 150,
    });
    expect(ed.checkRoutine(d)).toBeNull();
    await a.live.save(ed.saveRoutineWrites(stored, d));

    // Deleting the folder keeps its routine.
    const now = a.live.getSnapshot();
    await a.live.save(deleteFolder(now.folders, now.routines, 'folder-1'));

    a.transport!.fault = () => 'ok';
    expect(await a.engine!.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    await b.engine!.sync();
    await b.live.load();
    const there = b.live.getSnapshot();
    expect(there.folders).toEqual([]);
    expect(there.routines.map((r) => [r.id, r.folder_id])).toEqual(
      expect.arrayContaining([
        [IDS.routine, null],
        ['routine-new', null],
      ]),
    );
    const got = ed.loadRoutine(there, 'routine-new')!;
    expect(ed.saveRoutineWrites(got, d)).toEqual([]); // exactly what A saved
    expect(ed.exercisesIn(got).map((e) => [e.exercise_id, e.superset_group, e.alternates])).toEqual([
      [IDS.bench, 0, [IDS.incline]],
      [IDS.row, 0, []],
    ]);
  });

  it('the store refuses a rep range the server would (nothing written)', async () => {
    const { a } = await twoPhones();
    let d = ed.newRoutine('bad', { title: 'Bad', position: 9 });
    d = ed.addExercise(d, { id: IDS.bench }, randomUUID);
    d = ed.updateSet(d, d.sets[0]!.id, { reps_min: 10, reps_max: 5 });
    await expect(a.live.save(ed.saveRoutineWrites(null, d))).rejects.toBeInstanceOf(InvalidRowError);
    expect(ed.loadRoutine(a.live.getSnapshot(), 'bad')).toBeNull();
    expect(await a.store.pendingCount()).toBe(0);
  });

  it('the live session can’t be edited as history', async () => {
    const { a } = await twoPhones();
    await a.live.quickStart();
    const id = a.live.getSnapshot().session!.workout.id;
    await expect(a.live.save([{ table: 'fit_workouts', op: 'delete', id }])).rejects.toThrow(/in progress/);
    expect(a.live.getSnapshot().session).not.toBeNull();
  });
});
