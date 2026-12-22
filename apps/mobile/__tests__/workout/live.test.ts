import { randomUUID } from 'node:crypto';
import { FakeServer } from '../../test/fake-server';
import { ManualClock, settle } from '../../test/timers';
import { KV } from '../../src/workout/kv';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone, type WorkoutPhone } from '../../test/workout';
import { exercisesOf, setsOf } from '../../src/workout/session';
import { restRemaining } from '../../src/workout/rest';
import { PLACEHOLDER_TITLE, ROUTINE_TARGET_REASON } from '../../src/workout/plan';
import { type NewCustomExercise, customExerciseRow, exerciseWrite } from '../../src/workout/library';
import type { CachedCatalogExercise } from '../../src/workout/types';
import type { LocalWrite } from '../../src/sync/types';

/*
 * The live workout against a real local database (sql.js): every change is
 * on disk at once, a killed app resumes exactly where it was, and nothing
 * needs the network. "Killing" saves the database file and starts a new
 * phone from it, as the app does on its next launch.
 */

const MIN = 60_000;

async function seeded(clock = new ManualClock()) {
  const p = await workoutPhone(clock);
  await p.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
  await p.live.load();
  return p;
}

const snap = (p: WorkoutPhone) => p.live.getSnapshot();
const session = (p: WorkoutPhone) => snap(p).session!;
const card = (p: WorkoutPhone, i: number) => exercisesOf(session(p))[i]!;
const setsAt = (p: WorkoutPhone, i: number) => setsOf(session(p), card(p, i).id);

async function reopen(p: WorkoutPhone, clock: ManualClock) {
  return workoutPhone(clock, { bytes: p.kill() });
}

/** Saves an exercise of your own, as its form does. */
async function addOwn(p: WorkoutPhone, e: NewCustomExercise): Promise<string> {
  const row = customExerciseRow(randomUUID(), e);
  await p.live.save([exerciseWrite(row, {})]);
  return row.id;
}

describe('starting', () => {
  it('a routine becomes the session, each set with its target and reason', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    const s = session(p);
    expect(s.workout).toMatchObject({
      title: 'Push A',
      routine_id: IDS.routine,
      ended_at: null,
      local_date: '2026-12-01',
    });
    expect(exercisesOf(s).map((e) => [e.exercise_title, e.superset_group])).toEqual([
      ['Bench Press (Barbell)', null],
      ['Seated Row (Machine)', 1],
      ['Bicep Curl (Dumbbell)', 1],
    ]);
    expect(setsAt(p, 0).map((x) => [x.type, x.target_weight_kg, x.target_reps, x.target_reason])).toEqual([
      ['normal', 100, 5, ROUTINE_TARGET_REASON],
      ['normal', 100, 5, ROUTINE_TARGET_REASON],
      ['failure', 90, 8, ROUTINE_TARGET_REASON],
    ]);
    // On disk, not just in memory.
    expect(await p.rows('fit_workout_sets')).toHaveLength(4 + 7);
  });

  it('quick start is an empty workout; exercises come from the library', async () => {
    const p = await seeded();
    await p.live.quickStart();
    expect(session(p).exercises).toEqual([]);
    await p.live.addExercise(IDS.plank);
    expect(card(p, 0).exercise_title).toBe('Plank');
    expect(setsAt(p, 0)).toHaveLength(1);
  });

  it('a custom exercise can be made offline and added', async () => {
    const p = await seeded();
    await p.live.quickStart();
    const made = await addOwn(p, {
      title: 'Landmine Press',
      type: 'weight_reps',
      equipment: 'barbell',
      primary_muscle: 'shoulders',
    });
    await p.live.addExercise(made);
    expect(card(p, 0).exercise_id).toBe(made);
    expect((await p.rows('fit_exercises')).some((r) => r.title === 'Landmine Press')).toBe(true);
  });

  it('a new custom exercise counts as its own type at once, not weight and reps', async () => {
    const p = await seeded();
    await p.live.quickStart();
    const made = await addOwn(p, {
      title: 'Assisted Dip (Machine)',
      type: 'bodyweight_assisted_reps',
      equipment: 'machine',
      primary_muscle: 'triceps',
    });
    await p.live.addExercise(made);
    expect(p.live.infoFor(card(p, 0).id).type).toBe('bodyweight_assisted_reps');
    const set = setsAt(p, 0)[0]!;
    await p.live.updateSet(set.id, { weight_kg: 20, reps: 8 });
    await p.live.toggleSet(set.id);
    // Assistance takes weight off (no body weight known here): no volume, unlike 20 kg × 8.
    expect(p.live.totals()!.volume_kg).toBe(0);
    expect(p.live.totals()!.sets).toBe(1);
  });

  it('started before the catalog is cached, exercises get their titles when it arrives', async () => {
    const p = await workoutPhone(new ManualClock());
    const routine = libraryAndRoutine().filter(
      (w) => w.op === 'upsert' && w.table !== 'fit_exercises', // only catalog exercises, none cached
    );
    // Bench was logged before under its title, so that one is known already.
    await p.seed([...routine, ...lastWeeksBench()]);
    await p.live.load();
    expect(p.live.getSnapshot().catalogVersion).toBeNull();
    await p.live.startRoutine(IDS.routine);
    expect(exercisesOf(session(p)).map((e) => e.exercise_title)).toEqual([
      'Bench Press (Barbell)',
      PLACEHOLDER_TITLE,
      PLACEHOLDER_TITLE,
    ]);

    const cat = (id: string, title: string): CachedCatalogExercise => ({
      id,
      title,
      type: 'weight_reps',
      equipment: 'machine',
      primary_muscle: 'upper_back',
      secondary_muscles: [],
      aliases: [],
      category: 'strength',
      media: [],
    });
    await p.live.setCatalog({ version: 'v1', exercises: [cat(IDS.row, 'Seated Row (Machine)')] });
    const titles = (rows: { exercise_title: string }[]) => rows.map((e) => e.exercise_title);
    expect(titles(exercisesOf(session(p)))).toEqual([
      'Bench Press (Barbell)',
      'Seated Row (Machine)',
      PLACEHOLDER_TITLE, // still unknown
    ]);
    // On disk too, and a known title is never touched.
    const stored = (await p.rows('fit_workout_exercises')) as unknown as {
      workout_id: string;
      position: number;
      exercise_title: string;
    }[];
    expect(
      titles(
        stored.filter((e) => e.workout_id === session(p).workout.id).sort((a, b) => a.position - b.position),
      ),
    ).toEqual(['Bench Press (Barbell)', 'Seated Row (Machine)', PLACEHOLDER_TITLE]);
  });

  it('loads a catalog cached before it had media (an upgrade, offline) as having none', async () => {
    const p = await workoutPhone(new ManualClock());
    await p.kv.set(KV.catalog, {
      version: 'old',
      exercises: [
        {
          id: IDS.row,
          title: 'Seated Row (Machine)',
          type: 'weight_reps',
          equipment: 'machine',
          primary_muscle: 'upper_back',
          secondary_muscles: [],
          aliases: [],
          category: 'strength',
        },
      ],
    });
    await p.live.load();
    const snap = p.live.getSnapshot();
    expect(snap.catalogVersion).toBe('old');
    expect(snap.library.get(IDS.row)?.catalog?.media).toEqual([]);
  });
});

describe('an archived exercise still in a routine', () => {
  it('starts, logs and keeps notes as itself', async () => {
    const p = await seeded();
    const plank = snap(p).library.get(IDS.plank)!;
    const inRoutine = snap(p).routineExercises.find((e) => e.id === IDS.reBench)!;
    await p.seed([
      { table: 'fit_exercises', op: 'upsert', row: { ...plank.own!, archived: true } },
      { table: 'fit_routine_exercises', op: 'upsert', row: { ...inRoutine, exercise_id: IDS.plank } },
    ]);
    await p.live.load();
    expect(p.live.planFor(IDS.routine)[0]).toMatchObject({ title: 'Plank' });
    await p.live.startRoutine(IDS.routine);
    expect(card(p, 0).exercise_title).toBe('Plank');
    expect(p.live.infoFor(card(p, 0).id)).toMatchObject({ title: 'Plank', type: 'duration' });
    await p.live.setPinnedNote(IDS.plank, 'Elbows in');
    expect(snap(p).exercises.get(IDS.plank)?.pinned_note).toBe('Elbows in');
    expect(snap(p).library.has(IDS.plank)).toBe(false);
  });
});

describe('Previous and completing sets', () => {
  it('Previous is the same set from last time, counted per set type', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    const prev = setsAt(p, 0).map((x) => snap(p).previous.get(x.id));
    expect(prev.map((v) => v && [v.weight_kg, v.reps])).toEqual([
      [100, 5],
      [100, 5],
      [90, 8], // the first failure set lines up with last time's failure set
    ]);
    // The row exercise has never been done.
    expect(setsAt(p, 1).map((x) => snap(p).previous.get(x.id))).toEqual([null, null]);
  });

  it('✓ fills the target when nothing was entered, keeps what was, and stamps completed_at', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.startRoutine(IDS.routine);
    const [s1, s2] = setsAt(p, 0);
    await p.live.toggleSet(s1!.id);
    await p.live.updateSet(s2!.id, { reps: 4 });
    clock.advance(MIN);
    await p.live.toggleSet(s2!.id);
    const [d1, d2] = setsAt(p, 0);
    expect(d1).toMatchObject({ weight_kg: 100, reps: 5, completed_at: '2026-12-01T08:00:00.000Z' });
    expect(d2).toMatchObject({ weight_kg: 100, reps: 4, completed_at: '2026-12-01T08:01:00.000Z' });
    // Undoing a set keeps its values.
    await p.live.toggleSet(s2!.id);
    expect(setsAt(p, 0)[1]).toMatchObject({ reps: 4, completed_at: null });
  });

  it('with no target, ✓ fills from Previous', async () => {
    const p = await seeded();
    await p.live.quickStart();
    await p.live.addExercise(IDS.bench);
    const set = setsAt(p, 0)[0]!;
    await p.live.toggleSet(set.id);
    expect(setsAt(p, 0)[0]).toMatchObject({ weight_kg: 100, reps: 5, target_weight_kg: null });
  });

  it('a PR shows as soon as the set is done, never on the first session of an exercise', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    const bench = setsAt(p, 0);
    await p.live.updateSet(bench[0]!.id, { weight_kg: 105 });
    await p.live.toggleSet(bench[0]!.id);
    // 105 × 5 beats last week's 100 kg and its e1RM, not the 90 × 8 set's volume.
    expect(snap(p).prs.bySet.get(bench[0]!.id)).toEqual(['heaviest', 'e1rm']);
    expect(p.alerts.events).toContain('set done (PR)');
    // Matching last time is no record.
    const row = setsAt(p, 1);
    await p.live.toggleSet(row[0]!.id);
    expect(snap(p).prs.bySet.get(row[0]!.id)).toBeUndefined();
    // A warm-up never counts.
    await p.live.addWarmups(card(p, 0).id);
    const warm = setsAt(p, 0).find((x) => x.type === 'warmup')!;
    await p.live.updateSet(warm.id, { weight_kg: 200, reps: 10 });
    await p.live.toggleSet(warm.id);
    expect(snap(p).prs.bySet.get(warm.id)).toBeUndefined();
  });
});

describe('warm-ups', () => {
  it('one tap adds warm-ups from the first working set, before it; again replaces them', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    await p.live.addWarmups(card(p, 0).id);
    const shown = () => setsAt(p, 0).map((x) => [x.position, x.type, x.target_weight_kg, x.target_reps]);
    expect(shown()).toEqual([
      [0, 'warmup', 20, 10],
      [1, 'warmup', 40, 5],
      [2, 'warmup', 60, 3],
      [3, 'warmup', 80, 2],
      [4, 'normal', 100, 5],
      [5, 'normal', 100, 5],
      [6, 'failure', 90, 8],
    ]);
    await p.live.updateSet(setsAt(p, 0)[4]!.id, { weight_kg: 60 });
    await p.live.addWarmups(card(p, 0).id);
    expect(shown().filter((x) => x[1] === 'warmup')).toEqual([
      [0, 'warmup', 20, 10],
      [1, 'warmup', 25, 5],
      [2, 'warmup', 35, 3],
      [3, 'warmup', 47.5, 2],
    ]);
    // A dumbbell exercise has no bar.
    await p.live.addWarmups(card(p, 2).id);
    expect(
      setsAt(p, 2)
        .filter((x) => x.type === 'warmup')
        .map((x) => x.target_weight_kg),
    ).toEqual([5, 7.5, 10]);
  });
});

describe('rest timer', () => {
  it('starts on ✓ with the exercise rest, and survives the app being killed', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.startRoutine(IDS.routine);
    await p.live.toggleSet(setsAt(p, 0)[0]!.id);
    expect(restRemaining(snap(p).rest!, clock.now())).toBe(180);
    expect(p.alerts.events).toContain('schedule Bench Press (Barbell) 180s');

    // Locked, then killed; a minute later it's opened again.
    clock.advance(MIN);
    const q = await reopen(p, clock);
    expect(restRemaining(q.live.getSnapshot().rest!, clock.now())).toBe(120);
    await q.live.adjustRest(1);
    expect(restRemaining(q.live.getSnapshot().rest!, clock.now())).toBe(135);
    await q.live.adjustRest(-1);
    await q.live.adjustRest(-1);
    expect(restRemaining(q.live.getSnapshot().rest!, clock.now())).toBe(105);

    // Its JS timer fires while the app is open.
    clock.advance(105_000);
    await settle();
    expect(q.live.getSnapshot().rest).toBeNull();
    expect(q.alerts.events).toContain('rest over');
  });

  it('a rest that ran out while the app was dead is gone on the next launch', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.startRoutine(IDS.routine);
    await p.live.toggleSet(setsAt(p, 0)[0]!.id);
    const bytes = p.kill();
    clock.t += 10 * MIN; // no timers fire: the app isn't running
    const q = await workoutPhone(clock, { bytes });
    expect(q.live.getSnapshot().rest).toBeNull();
    expect(await q.kv.get('workout.rest')).toBeNull();
    // Its "Resting" notification is taken down.
    expect(q.alerts.events).toEqual(['cancel']);
  });

  it('skip cancels it, and the settings default applies without a routine rest', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.quickStart();
    await p.live.addExercise(IDS.bench);
    await p.live.toggleSet(setsAt(p, 0)[0]!.id);
    expect(restRemaining(snap(p).rest!, clock.now())).toBe(90);
    await p.live.skipRest();
    expect(snap(p).rest).toBeNull();
    expect(p.alerts.events.at(-1)).toBe('cancel');
  });

  it('in a superset it runs after the last exercise of the round', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.startRoutine(IDS.routine);
    const [row, curl] = [setsAt(p, 1), setsAt(p, 2)];
    await p.live.toggleSet(row[0]!.id);
    expect(snap(p).rest).toBeNull(); // on to the curls
    await p.live.toggleSet(curl[0]!.id);
    expect(restRemaining(snap(p).rest!, clock.now())).toBe(75); // the curl's rest
    await p.live.skipRest();
    // A round where the curls are already done: the row is last, so it rests.
    await p.live.toggleSet(curl[1]!.id);
    await p.live.skipRest();
    await p.live.toggleSet(row[1]!.id);
    expect(restRemaining(snap(p).rest!, clock.now())).toBe(90); // the row has no rest of its own
  });
});

describe('editing during a session', () => {
  it('backup swap records substituted_for, keeps the planned reps, drops the weights', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    const bench = card(p, 0).id;
    expect(p.live.backupsFor(bench).map((e) => e.id)).toEqual([IDS.incline]);
    await p.live.swapExercise(bench, IDS.incline);
    expect(card(p, 0)).toMatchObject({ exercise_id: IDS.incline, substituted_for: IDS.bench });
    expect(setsAt(p, 0).map((x) => [x.target_weight_kg, x.target_reps])).toEqual([
      [null, 5],
      [null, 5],
      [null, 8],
    ]);
    // The rest still comes from the planned exercise.
    await p.live.toggleSet(setsAt(p, 0)[0]!.id);
    expect(snap(p).rest!.endsAt - snap(p).rest!.startedAt).toBe(180_000);
    // Swapping back is no substitution (once nothing is done).
    await p.live.toggleSet(setsAt(p, 0)[0]!.id);
    expect(p.live.backupsFor(bench).map((e) => e.id)).toEqual([IDS.bench]);
    await p.live.swapExercise(bench, IDS.bench);
    expect(card(p, 0)).toMatchObject({ exercise_id: IDS.bench, substituted_for: null });
  });

  it('delete with undo, copy a set, reorder and superset exercises', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    const bench = () => setsAt(p, 0).map((x) => [x.position, x.type, x.target_reps]);
    const second = setsAt(p, 0)[1]!;
    await p.live.removeSet(second.id);
    expect(bench()).toEqual([
      [0, 'normal', 5],
      [1, 'failure', 8],
    ]);
    expect(snap(p).undo?.label).toBe('Set removed');
    await p.live.undo();
    expect(setsAt(p, 0).map((x) => x.id)[1]).toBe(second.id);
    expect(bench()).toEqual([
      [0, 'normal', 5],
      [1, 'normal', 5],
      [2, 'failure', 8],
    ]);

    await p.live.updateSet(setsAt(p, 0)[2]!.id, { weight_kg: 85, reps: 9 });
    await p.live.copySet(setsAt(p, 0)[2]!.id);
    expect(
      setsAt(p, 0)
        .slice(2)
        .map((x) => [x.position, x.weight_kg, x.reps, x.completed_at]),
    ).toEqual([
      [2, 85, 9, null],
      [3, 85, 9, null],
    ]);

    const curl = card(p, 2).id;
    await p.live.removeExercise(curl);
    expect(exercisesOf(session(p)).map((e) => [e.exercise_title, e.superset_group])).toEqual([
      ['Bench Press (Barbell)', null],
      ['Seated Row (Machine)', null], // a superset of one is none
    ]);
    await p.live.undo();
    // The superset comes back with it.
    expect(exercisesOf(session(p)).map((e) => [e.exercise_title, e.superset_group])).toEqual([
      ['Bench Press (Barbell)', null],
      ['Seated Row (Machine)', 1],
      ['Bicep Curl (Dumbbell)', 1],
    ]);
    expect(setsAt(p, 2)).toHaveLength(2);
    const onDisk = await p.rows('fit_workout_exercises');
    expect(onDisk.find((e) => e.id === card(p, 1).id)).toMatchObject({ superset_group: 1 });

    await p.live.moveExercise(card(p, 0).id, 1);
    expect(exercisesOf(session(p)).map((e) => [e.position, e.exercise_title])).toEqual([
      [0, 'Seated Row (Machine)'],
      [1, 'Bench Press (Barbell)'],
      [2, 'Bicep Curl (Dumbbell)'],
    ]);
    // Bench joins the curls' superset (the row is still in it).
    await p.live.toggleSuperset(card(p, 1).id);
    expect(exercisesOf(session(p)).map((e) => e.superset_group)).toEqual([1, 1, 1]);
    await p.live.toggleSuperset(card(p, 1).id);
    expect(exercisesOf(session(p)).map((e) => e.superset_group)).toEqual([1, null, 1]);
  });

  it('the pinned note is the account’s own field, kept on the exercise', async () => {
    const p = await seeded();
    await p.live.setPinnedNote(IDS.row, 'Seat at 4');
    expect(snap(p).library.get(IDS.row)?.pinned_note).toBe('Seat at 4');
    const q = await reopen(p, new ManualClock());
    expect(q.live.getSnapshot().library.get(IDS.row)?.pinned_note).toBe('Seat at 4');
  });

  it('timed exercises use the stopwatch, which survives a kill', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.quickStart();
    await p.live.addExercise(IDS.plank);
    const set = setsAt(p, 0)[0]!;
    await p.live.startStopwatch(set.id);
    clock.advance(30_000);
    const q = await reopen(p, clock);
    clock.advance(15_000);
    await q.live.toggleSet(set.id); // ✓ stops it
    expect(setsOf(q.live.getSnapshot().session!, card(q, 0).id)[0]).toMatchObject({ duration_s: 45 });
    expect(q.live.getSnapshot().stopwatch).toBeNull();
  });
});

describe('finishing', () => {
  it('writes ended_at with title and notes, drops what was not done, and summarizes', async () => {
    const clock = new ManualClock();
    const p = await seeded(clock);
    await p.live.startRoutine(IDS.routine);
    const bench = setsAt(p, 0);
    await p.live.updateSet(bench[0]!.id, { weight_kg: 102.5 });
    await p.live.toggleSet(bench[0]!.id);
    await p.live.toggleSet(bench[1]!.id);
    clock.advance(45 * MIN);
    const summary = await p.live.finish({ title: '  Heavy push ', notes: 'Felt good' });
    expect(summary).toMatchObject({ title: 'Heavy push', durationS: 45 * 60, sets: 2, volumeKg: 1012.5 });
    expect(summary!.prs.map((x) => x.kind)).toEqual(expect.arrayContaining(['heaviest', 'e1rm']));

    const [w] = (await p.rows('fit_workouts')).filter((r) => r.id !== 'old-w');
    expect(w).toMatchObject({
      title: 'Heavy push',
      notes: 'Felt good',
      ended_at: '2026-12-01T08:45:00.000Z',
    });
    expect((await p.rows('fit_workout_exercises')).filter((r) => r.workout_id === w!.id)).toHaveLength(1);
    expect(snap(p).session).toBeNull();
    expect(snap(p).finished?.title).toBe('Heavy push');

    // The next session's Previous comes from this one.
    clock.advance(24 * 60 * MIN);
    await p.live.startRoutine(IDS.routine);
    const prev = setsAt(p, 0).map((x) => snap(p).previous.get(x.id));
    expect(prev.map((v) => v && [v.weight_kg, v.reps])).toEqual([[102.5, 5], [100, 5], null]);
  });

  it('discard removes the whole session', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    await p.live.toggleSet(setsAt(p, 0)[0]!.id);
    await p.live.discard();
    expect(snap(p).session).toBeNull();
    expect(await p.rows('fit_workouts')).toHaveLength(1);
    expect(snap(p).rest).toBeNull();
  });

  it('a discard that fails to write keeps the session and says so', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('disk full'));
    await expect(p.live.discard()).resolves.toBeUndefined();
    expect(snap(p).session).not.toBeNull();
    expect(snap(p).error).toBe('disk full');
  });

  it('saving an edit keeps an error it didn’t cause, and its own when reading back fails too', async () => {
    const p = await seeded();
    await p.live.startRoutine(IDS.routine);
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('disk full'));
    await p.live.discard();
    const folder = (title: string): LocalWrite[] => [
      { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f1', title, position: 0 } },
    ];
    await p.live.save(folder('Upper'));
    expect(snap(p).folders.map((f) => f.title)).toEqual(['Upper']);
    expect(snap(p).error).toBe('disk full'); // the session's failed discard still shows
    jest.spyOn(p.store, 'write').mockRejectedValueOnce(new Error('database locked'));
    jest.spyOn(p.store, 'rows').mockRejectedValueOnce(new Error('read failed'));
    await expect(p.live.save(folder('Lower'))).rejects.toThrow('database locked');
    expect(snap(p).error).toBe('disk full');
  });
});

describe('the exit criterion: a full session survives airplane mode and an app kill', () => {
  it('logged offline, killed twice, finished, then synced to the server and another phone', async () => {
    const clock = new ManualClock();
    const server = new FakeServer({ now: clock.now });
    let p = await workoutPhone(clock, { server });
    await p.seed([...libraryAndRoutine(), ...lastWeeksBench()]);
    await p.engine!.sync();
    await p.live.load();
    p.transport!.fault = () => 'offline'; // airplane mode from here on

    await p.live.startRoutine(IDS.routine);
    await p.live.addWarmups(card(p, 0).id);
    for (const x of setsAt(p, 0).slice(0, 5)) {
      await p.live.toggleSet(x.id);
      clock.advance(2 * MIN);
    }
    const before = session(p);
    expect(await p.engine!.sync()).toMatchObject({ phase: 'offline' });

    // Killed mid-rest.
    p = await workoutPhone(clock, { bytes: p.kill(), server });
    p.transport!.fault = () => 'offline';
    expect(session(p)).toEqual({
      workout: before.workout,
      exercises: expect.arrayContaining(before.exercises),
      sets: expect.arrayContaining(before.sets),
    });
    expect(session(p).sets).toHaveLength(before.sets.length);
    expect(snap(p).rest).not.toBeNull();
    expect(snap(p).prs).toEqual(expect.objectContaining({ list: expect.any(Array) }));

    // Superset, edited, killed again.
    await p.live.toggleSet(setsAt(p, 1)[0]!.id);
    await p.live.toggleSet(setsAt(p, 2)[0]!.id);
    await p.live.removeSet(setsAt(p, 2)[1]!.id);
    p = await workoutPhone(clock, { bytes: p.kill(), server });
    p.transport!.fault = () => 'offline';
    expect(setsAt(p, 2)).toHaveLength(1);

    clock.advance(10 * MIN);
    const summary = await p.live.finish({ title: 'Push A', notes: null });
    expect(summary!.sets).toBe(3); // a bench, a row and a curl set: warm-ups never count
    const workoutId = summary!.workoutId;

    // Back online.
    p.transport!.fault = () => 'ok';
    expect(await p.engine!.sync()).toMatchObject({ phase: 'idle', pending: 0, rejected: 0 });
    const onServer = server.snapshot();
    expect(onServer[`fit_workouts/${workoutId}`]).toMatchObject({ ended_at: expect.any(String) });

    const other = await workoutPhone(clock, { server });
    await other.engine!.sync();
    await other.live.load();
    const there = other.live.getSnapshot().history.find((w) => w.id === workoutId)!;
    expect(there.exercises.map((e) => e.sets.length)).toEqual([5, 1, 1]); // 4 warm-ups + 1
  });
});
