import { fitnessRowRule, fitnessRowSchemas } from '@macrotracker/shared';
import * as ed from '../../src/routines/editor';
import {
  deleteFolder,
  groupRoutines,
  moveFolder,
  moveRoutine,
  moveToFolder,
  newFolder,
  nextRoutinePosition,
  renameFolder,
} from '../../src/routines/list';
import { describeSchedule, noPlan, weekStartOf } from '../../src/routines/planned';
import { emptySet } from '../../src/workout/session';
import type { RoutineFolderRow, RoutineRow, ScheduleRow, Session } from '../../src/workout/types';

let seq = 0;
const uuid = () => `u${++seq}`;
const ex = (id: string) => ({ id });

/** A routine with bench (3 sets), row and curl. */
function draft(): ed.RoutineDraft {
  let d = ed.newRoutine('r1', { title: 'Push A', position: 0 });
  d = ed.addExercise(d, ex('bench'), uuid);
  d = ed.addExercise(d, ex('row'), uuid);
  d = ed.addExercise(d, ex('curl'), uuid);
  const bench = ed.exercisesIn(d)[0]!.id;
  d = ed.updateSet(d, ed.setsIn(d, bench)[0]!.id, { reps_min: 6, reps_max: 8, weight_kg: 100 });
  d = ed.addSet(d, bench, uuid);
  d = ed.addSet(d, bench, uuid);
  return d;
}
const ids = (d: ed.RoutineDraft) => ed.exercisesIn(d).map((e) => e.exercise_id);
const groups = (d: ed.RoutineDraft) => ed.exercisesIn(d).map((e) => e.superset_group);

describe('the routine editor', () => {
  it('adds exercises with one set; added sets copy the last one', () => {
    const d = draft();
    expect(ids(d)).toEqual(['bench', 'row', 'curl']);
    const bench = ed.exercisesIn(d)[0]!;
    const sets = ed.setsIn(d, bench.id);
    expect(sets.map((s) => [s.position, s.reps_min, s.reps_max, s.weight_kg])).toEqual([
      [0, 6, 8, 100],
      [1, 6, 8, 100],
      [2, 6, 8, 100],
    ]);
    expect(new Set(sets.map((s) => s.id)).size).toBe(3);
    expect(ed.setsIn(d, ed.exercisesIn(d)[1]!.id)).toHaveLength(1);
  });

  it('moves, removes and renumbers', () => {
    let d = draft();
    const [bench, row, curl] = ed.exercisesIn(d);
    d = ed.moveExercise(d, curl!.id, -1);
    expect(ids(d)).toEqual(['bench', 'curl', 'row']);
    expect(ed.moveExercise(d, bench!.id, -1)).toBe(d);
    d = ed.removeExercise(d, bench!.id);
    expect(ids(d)).toEqual(['curl', 'row']);
    expect(ed.exercisesIn(d).map((e) => e.position)).toEqual([0, 1]);
    expect(d.sets.some((s) => s.routine_exercise_id === bench!.id)).toBe(false);
    const rowSet = ed.setsIn(d, row!.id)[0]!;
    d = ed.addSet(d, row!.id, uuid);
    d = ed.removeSet(d, rowSet.id);
    expect(ed.setsIn(d, row!.id).map((s) => s.position)).toEqual([0]);
  });

  it('groups supersets with the next exercise, and dissolves a superset of one', () => {
    let d = draft();
    const [bench, row, curl] = ed.exercisesIn(d);
    d = ed.toggleSuperset(d, row!.id);
    expect(groups(d)).toEqual([null, 0, 0]);
    d = ed.toggleSuperset(d, bench!.id); // joins row's group
    expect(groups(d)).toEqual([0, 0, 0]);
    d = ed.toggleSuperset(d, row!.id); // out; bench and curl stay grouped
    expect(groups(d)).toEqual([0, null, 0]);
    expect(ed.supersetNames(ed.exercisesIn(d)).get(0)).toBe('Superset A');
    d = ed.removeExercise(d, curl!.id); // bench is left alone in it
    expect(groups(d)).toEqual([null, null]);
    expect(ed.toggleSuperset(d, ed.exercisesIn(d)[1]!.id)).toBe(d); // the last has no next
  });

  it('keeps backups distinct from the planned exercise, at most 20', () => {
    let d = draft();
    const bench = ed.exercisesIn(d)[0]!.id;
    d = ed.addAlternate(d, bench, 'incline');
    d = ed.addAlternate(d, bench, 'incline');
    d = ed.addAlternate(d, bench, 'bench');
    expect(ed.exercisesIn(d)[0]!.alternates).toEqual(['incline']);
    for (let i = 0; i < 25; i++) d = ed.addAlternate(d, bench, `alt${i}`);
    expect(ed.exercisesIn(d)[0]!.alternates).toHaveLength(ed.MAX_ALTERNATES);
    d = ed.removeAlternate(d, bench, 'incline');
    expect(ed.exercisesIn(d)[0]!.alternates).not.toContain('incline');
    // Replacing with a backup makes it the planned one.
    d = ed.addAlternate(d, bench, 'dumbbell');
    d = ed.replaceExercise(d, bench, 'alt0');
    expect(ed.exercisesIn(d)[0]).toMatchObject({ exercise_id: 'alt0' });
    expect(ed.exercisesIn(d)[0]!.alternates).not.toContain('alt0');
  });

  it('stores the progression rule (the engine comes with F5)', () => {
    expect(ed.defaultProgression('double', 'lb')).toEqual({
      rule: 'double',
      increment: 5,
      increment_unit: 'lb',
      stall_limit: 3,
      deload_percent: 10,
    });
    const p = ed.withRule(null, 'linear', 'kg')!;
    expect(p).toMatchObject({ increment: 2.5, increment_unit: 'kg' });
    expect(ed.withRule({ ...p, stall_limit: 5 }, 'triple', 'kg')).toMatchObject({
      rule: 'triple',
      stall_limit: 5,
    });
    expect(ed.withRule(p, 'time', 'kg')).toMatchObject({ rule: 'time', increment_unit: 's', increment: 5 });
    expect(ed.withRule(p, null, 'kg')).toBeNull();
    let d = draft();
    const bench = ed.exercisesIn(d)[0]!.id;
    d = ed.patchExercise(d, bench, { progression: p, rest_seconds: 180, notes: 'pause' });
    const row = ed.saveRoutineWrites(null, d).find((w) => w.op === 'upsert' && w.row.id === bench)!;
    expect(row.op === 'upsert' && fitnessRowSchemas.fit_routine_exercises.parse(row.row)).toMatchObject({
      progression: p,
      rest_seconds: 180,
    });
  });

  it('enforces the limits: 30 exercises, 20 sets', () => {
    let d = ed.newRoutine('big', { title: 'Big', position: 0 });
    for (let i = 0; i < 35; i++) d = ed.addExercise(d, ex(`e${i}`), uuid);
    expect(d.exercises).toHaveLength(ed.MAX_EXERCISES);
    expect(ed.canAddExercise(d)).toBe(false);
    const first = ed.exercisesIn(d)[0]!.id;
    for (let i = 0; i < 25; i++) d = ed.addSet(d, first, uuid);
    expect(ed.setsIn(d, first)).toHaveLength(ed.MAX_SETS);
    expect(ed.canAddSet(d, first)).toBe(false);
    expect(ed.checkRoutine(d)).toBeNull();
  });

  it('refuses what the server would: no name, a rep range upside down', () => {
    let d = draft();
    expect(ed.checkRoutine(ed.patchRoutine(d, { title: '  ' }))).toMatch(/name/);
    const bench = ed.exercisesIn(d)[0]!.id;
    d = ed.updateSet(d, ed.setsIn(d, bench)[1]!.id, { reps_min: 12, reps_max: 8 });
    expect(ed.checkRoutine(d, () => 'Bench Press')).toBe(
      "Bench Press, set 2: the rep range's low end is above its high end.",
    );
    const bad = ed
      .saveRoutineWrites(null, d)
      .find((w) => w.table === 'fit_routine_sets' && w.op === 'upsert' && w.row.reps_min === 12)!;
    expect(bad.op === 'upsert' && fitnessRowRule(bad.table, bad.row)).toBe('reps_min is more than reps_max');
  });

  it('saves the difference, and deletes what was removed', () => {
    const d = draft();
    const writes = ed.saveRoutineWrites(null, d);
    expect(writes.filter((w) => w.table === 'fit_routines')).toHaveLength(1);
    expect(writes.filter((w) => w.table === 'fit_routine_exercises')).toHaveLength(3);
    expect(writes.filter((w) => w.table === 'fit_routine_sets')).toHaveLength(5);
    for (const w of writes) if (w.op === 'upsert') fitnessRowSchemas[w.table].parse(w.row);
    expect(ed.saveRoutineWrites(d, d)).toEqual([]);
    const curl = ed.exercisesIn(d)[2]!;
    const changed = ed.removeExercise(ed.patchRoutine(d, { title: ' Push B ' }), curl.id);
    expect(ed.saveRoutineWrites(d, changed).map((w) => `${w.op} ${w.table}`)).toEqual([
      'delete fit_routine_sets',
      'delete fit_routine_exercises',
      'upsert fit_routines',
    ]);
    expect(ed.saveRoutineWrites(d, changed).find((w) => w.table === 'fit_routines')).toMatchObject({
      row: { title: 'Push B' },
    });
    expect(ed.deleteRoutineWrites(d).map((w) => w.table)).toEqual([
      ...Array(5).fill('fit_routine_sets'),
      ...Array(3).fill('fit_routine_exercises'),
      'fit_routines',
    ]);
  });
});

describe('Save as routine', () => {
  const session = (): Session => {
    const w = {
      id: 'w1',
      routine_id: null,
      schedule_slot: null,
      title: 'Tuesday pull',
      notes: null,
      started_at: '2026-12-01T08:00:00.000Z',
      ended_at: '2026-12-01T09:00:00.000Z',
      local_date: '2026-12-01',
    };
    const we = (
      id: string,
      exercise_id: string,
      position: number,
      superset_group: number | null,
      extra = {},
    ) => ({
      id,
      workout_id: 'w1',
      exercise_id,
      exercise_title: exercise_id,
      substituted_for: null,
      position,
      superset_group,
      notes: null,
      ...extra,
    });
    const set = (
      id: string,
      e: string,
      position: number,
      type: 'warmup' | 'normal',
      kg: number | null,
      reps: number | null,
    ) => ({
      ...emptySet(id, e, position, type),
      weight_kg: kg,
      reps,
      rpe: 8,
      completed_at: w.ended_at,
    });
    return {
      workout: w,
      exercises: [
        we('e0', 'row', 0, 7, { substituted_for: 'pulldown', notes: 'slow' }),
        we('e1', 'curl', 1, 7),
        we('e2', 'plank', 2, 3),
      ],
      sets: [
        set('s0', 'e0', 0, 'warmup', 40, 10),
        set('s1', 'e0', 1, 'normal', 60, 10),
        set('s2', 'e1', 0, 'normal', 14, 12),
        { ...set('s3', 'e2', 0, 'normal', null, null), duration_s: 60 },
      ],
    };
  };

  it('maps exercises, supersets, backups and sets', () => {
    const d = ed.routineFromWorkout(session(), { id: 'new', position: 4 }, uuid);
    expect(d.routine).toEqual({
      id: 'new',
      folder_id: null,
      title: 'Tuesday pull',
      notes: null,
      position: 4,
    });
    const es = ed.exercisesIn(d);
    expect(es.map((e) => [e.exercise_id, e.superset_group, e.alternates, e.notes])).toEqual([
      ['row', 0, ['pulldown'], 'slow'], // the one done; the planned one becomes its backup
      ['curl', 0, [], null],
      ['plank', null, [], null], // a superset of one is none
    ]);
    expect(
      ed.setsIn(d, es[0]!.id).map((s) => [s.type, s.weight_kg, s.reps_min, s.reps_max, s.rpe_target]),
    ).toEqual([
      ['warmup', 40, 10, 10, null],
      ['normal', 60, 10, 10, null],
    ]);
    expect(ed.setsIn(d, es[2]!.id)[0]).toMatchObject({ duration_s: 60, reps_min: null });
    for (const w of ed.saveRoutineWrites(null, d))
      if (w.op === 'upsert') fitnessRowSchemas[w.table].parse(w.row);
  });

  it('cuts a workout to the routine limits', () => {
    const s = session();
    const many: Session = {
      ...s,
      exercises: Array.from({ length: 33 }, (_, i) => ({
        ...s.exercises[1]!,
        id: `x${i}`,
        position: i,
        superset_group: null,
      })),
      sets: Array.from({ length: 25 }, (_, i) => ({
        ...s.sets[2]!,
        id: `y${i}`,
        workout_exercise_id: 'x0',
        position: i,
      })),
    };
    const d = ed.routineFromWorkout(many, { id: 'cut', position: 0 }, uuid);
    expect(d.exercises).toHaveLength(30);
    expect(ed.setsIn(d, ed.exercisesIn(d)[0]!.id)).toHaveLength(20);
    expect(ed.checkRoutine(d)).toBeNull();
  });
});

describe('folders', () => {
  const folder = (id: string, position: number): RoutineFolderRow => ({
    id,
    title: id.toUpperCase(),
    position,
  });
  const routine = (id: string, folder_id: string | null, position: number): RoutineRow => ({
    id,
    folder_id,
    title: id,
    notes: null,
    position,
  });
  const folders = [folder('f2', 1), folder('f1', 0)];
  const routines = [
    routine('a', 'f1', 1),
    routine('b', 'f1', 0),
    routine('c', null, 0),
    routine('d', 'gone', 3), // its folder was deleted on another phone
    routine('e', 'f2', 0),
  ];
  const apply = (rs: RoutineRow[], writes: ReturnType<typeof moveRoutine>) =>
    rs.map((r) => {
      const w = writes.find((x) => x.op === 'upsert' && x.row.id === r.id);
      return w && w.op === 'upsert' ? (w.row as RoutineRow) : r;
    });
  const shape = (fs: RoutineFolderRow[], rs: RoutineRow[]) =>
    groupRoutines(fs, rs).map((g) => [g.folder?.id ?? null, g.routines.map((r) => r.id)]);

  it('groups routines by folder, in order; a missing folder means none', () => {
    expect(shape(folders, routines)).toEqual([
      ['f1', ['b', 'a']],
      ['f2', ['e']],
      [null, ['c', 'd']],
    ]);
    expect(shape([], [])).toEqual([[null, []]]);
  });

  it('reorders within a folder', () => {
    const next = apply(routines, moveRoutine(folders, routines, 'a', -1));
    expect(shape(folders, next)[0]).toEqual(['f1', ['a', 'b']]);
    expect(moveRoutine(folders, routines, 'b', -1)).toEqual([]);
    expect(moveFolder(folders, 'f2', -1).map((w) => w.op === 'upsert' && [w.row.id, w.row.position])).toEqual(
      [
        ['f2', 0],
        ['f1', 1],
      ],
    );
  });

  it('moves a routine to the end of another folder', () => {
    expect(moveToFolder(folders, routines, 'c', 'f1')).toEqual([
      { table: 'fit_routines', op: 'upsert', row: { ...routines[2], folder_id: 'f1', position: 2 } },
    ]);
    expect(moveToFolder(folders, routines, 'a', 'f1')).toEqual([]);
    expect(moveToFolder(folders, routines, 'a', 'nope')).toEqual([]);
    expect(nextRoutinePosition(folders, routines, null)).toBe(4);
  });

  it('the editor puts a routine moved to another folder at its end, and back at its old place', () => {
    const stored = ed.loadRoutine({ routines, routineExercises: [], routineSets: [] }, 'a')!;
    const there = ed.moveRoutineDraft(stored, 'f2', { folders, routines, stored: stored.routine });
    expect(there.routine).toEqual({ ...routines[0], folder_id: 'f2', position: 1 });
    expect(ed.moveRoutineDraft(there, null, { folders, routines, stored: stored.routine }).routine).toEqual({
      ...routines[0],
      folder_id: null,
      position: 4,
    });
    // Back home: where it was, so the routine isn't changed at all.
    const back = ed.moveRoutineDraft(there, 'f1', { folders, routines, stored: stored.routine });
    expect(back.routine).toEqual(routines[0]);
    expect(ed.routineEdited(stored, back)).toBe(false);
    // Its own row (here moved to f2 on another phone since) doesn't count in the new folder.
    const synced = routines.map((r) => (r.id === 'a' ? { ...r, folder_id: 'f2', position: 5 } : r));
    expect(
      ed.moveRoutineDraft(stored, 'f2', { folders, routines: synced, stored: stored.routine }).routine
        .position,
    ).toBe(1);
    expect(ed.moveRoutineDraft(stored, 'f1', { folders, routines, stored: stored.routine })).toBe(stored);
  });

  it('a routine stored untrimmed or with gaps is not edited when only opened', () => {
    const d = draft();
    const bench = ed.exercisesIn(d)[0]!;
    const stored: ed.RoutineDraft = {
      routine: { ...d.routine, title: 'Push A ', notes: '  ' },
      exercises: d.exercises.map((e) => ({ ...e, position: e.position * 3 })),
      sets: d.sets.map((x) => (x.routine_exercise_id === bench.id ? { ...x, position: x.position + 5 } : x)),
    };
    expect(ed.saveRoutineWrites(stored, stored).length).toBeGreaterThan(0); // a save would tidy it
    expect(ed.routineEdited(stored, stored)).toBe(false);
    expect(ed.routineEdited(stored, ed.patchRoutine(stored, { title: 'Push B' }))).toBe(true);
    expect(ed.normalizeRoutine(stored).routine).toMatchObject({ title: 'Push A', notes: null });
  });

  it('deleting a folder keeps its routines, outside any folder', () => {
    const writes = deleteFolder(folders, routines, 'f1');
    expect(writes[0]).toEqual({ table: 'fit_routine_folders', op: 'delete', id: 'f1' });
    expect(
      writes.slice(1).map((w) => w.op === 'upsert' && [w.row.id, w.row.folder_id, w.row.position]),
    ).toEqual([
      ['b', null, 4],
      ['a', null, 5],
    ]);
    const after = apply(routines, writes);
    expect(shape([folder('f2', 1)], after)).toEqual([
      ['f2', ['e']],
      [null, ['c', 'd', 'b', 'a']],
    ]);
  });

  it('makes and renames folders', () => {
    expect(newFolder(folders, 'f3', '  Legs ')).toEqual([
      { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f3', title: 'Legs', position: 2 } },
    ]);
    expect(newFolder(folders, 'f3', '  ')).toEqual([]);
    expect(renameFolder(folders, 'f1', 'Upper')).toEqual([
      { table: 'fit_routine_folders', op: 'upsert', row: { id: 'f1', title: 'Upper', position: 0 } },
    ]);
    expect(renameFolder(folders, 'f1', 'F1')).toEqual([]);
  });
});

describe('the schedule (read-only until F5)', () => {
  it('describes a synced schedule and plans nothing yet', () => {
    const routines: RoutineRow[] = [{ id: 'r1', folder_id: null, title: 'Push A', notes: null, position: 0 }];
    const weekly: ScheduleRow = {
      id: 's',
      mode: 'weekly',
      week_start: 'sun',
      active: true,
      slots: [
        { slot: 3, routine_id: null },
        { slot: 1, routine_id: 'r1' },
        { slot: 5, routine_id: 'gone' },
      ],
    };
    expect(describeSchedule(weekly, routines)).toEqual([
      'Mon: Push A',
      'Wed: Rest',
      'Fri: A deleted routine',
    ]);
    expect(
      describeSchedule({ ...weekly, mode: 'rotation', slots: [{ slot: 0, routine_id: 'r1' }] }, routines),
    ).toEqual(['Day 1: Push A']);
    expect(weekStartOf(weekly)).toBe('sun');
    expect(weekStartOf(null)).toBe('mon');
    expect(noPlan({ schedule: weekly, moves: [], routines, history: [], today: '2026-12-01' })).toBeNull();
  });
});
