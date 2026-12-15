import { fitnessRowSchemas } from '@macrotracker/shared';
import { ManualClock } from '../../test/timers';
import { IDS, lastWeeksBench, libraryAndRoutine, workoutPhone } from '../../test/workout';
import {
  activeGym,
  addMachine,
  addPlate,
  deleteGymWrites,
  draftOf,
  gymSpec,
  gymSummary,
  gymWrites,
  loaderFor,
  plateLine,
  removeAt,
  rowOf,
  starterGym,
  toggleExercise,
  updateAt,
} from '../../src/settings/gyms';
import { settingsBase } from '../../src/settings/settings';
import type { LocalWrite } from '../../src/sync/types';
import { exercisesOf, setsOf } from '../../src/workout/session';
import { prefsFrom, type GymRow } from '../../src/workout/types';

/*
 * Gyms on the phone (F7): the editor's draft ↔ row, the active gym in the
 * settings, the plate line on a set row, and Start and the warm-up
 * calculator rounding to what the active gym can load.
 */

/** A kg gym without 2.5 or 1.25 plates: barbell totals go 20, 30, 40 … */
const noSmallPlates = (): GymRow => ({
  ...starterGym('gym-basement', 'kg'),
  name: 'Basement',
  plates: [
    { weight: 20, unit: 'kg', count: 8 },
    { weight: 10, unit: 'kg', count: 2 },
    { weight: 5, unit: 'kg', count: 2 },
  ],
});

describe('gym drafts', () => {
  it('a starter gym round-trips through the draft and validates', () => {
    for (const unit of ['kg', 'lb'] as const) {
      const g = starterGym('g1', unit);
      expect(fitnessRowSchemas.fit_gyms.safeParse(g).success).toBe(true);
      expect(rowOf(draftOf(g))).toEqual(g);
    }
    expect(gymSummary(starterGym('g', 'lb'))).toBe('45 lb bar, 24 plates, dumbbells 5–100');
  });

  it('edits lists and parses numbers, refusing what the row schema would', () => {
    let d = draftOf(starterGym('g1', 'kg'));
    d = addPlate(d);
    d = updateAt(d, 'plates', d.plates.length - 1, { weight: '0,5', count: '2' });
    d = removeAt(d, 'dumbbells', 0);
    d = addMachine(d, 'm1');
    d = updateAt(d, 'machines', 0, { name: 'Cable', min: '5', max: '95', step: '7.5', add_ons: '2.5, 1.25' });
    const row = rowOf(d);
    expect(row.plates.at(-1)).toEqual({ weight: 0.5, unit: 'kg', count: 2 });
    expect(row.dumbbells).toEqual([]);
    expect(row.machines[0]).toMatchObject({
      id: 'm1',
      stack: [],
      range: { min: 5, max: 95, step: 7.5 },
      add_ons: [2.5, 1.25],
    });

    expect(() => rowOf({ ...d, name: ' ' })).toThrow('Give the gym a name');
    expect(() => rowOf(updateAt(d, 'plates', 0, { weight: 'heavy' }))).toThrow('Plate 1: enter a number');
    expect(() => rowOf(updateAt(d, 'machines', 0, { min: '', max: '', pins: '' }))).toThrow(
      'Cable: give its stack',
    );
    expect(() => rowOf({ ...d, dumbbells: [{ min: '20', max: '10', step: '2' }] })).toThrow(
      'min is more than max',
    );
  });

  it('lists an exercise on one bar or machine at a time', () => {
    let d = addMachine(draftOf(starterGym('g1', 'kg')), 'm1');
    d = toggleExercise(d, 'bars', 0, 'ex-1');
    expect(d.bars[0]!.exercise_ids).toEqual(['ex-1']);
    d = toggleExercise(d, 'machines', 0, 'ex-1');
    expect(d.bars[0]!.exercise_ids).toEqual([]);
    expect(d.machines[0]!.exercise_ids).toEqual(['ex-1']);
    d = toggleExercise(d, 'machines', 0, 'ex-1');
    expect(d.machines[0]!.exercise_ids).toEqual([]);
  });

  it('saving can make it the active gym; deleting the active gym clears it', () => {
    const settings = settingsBase(null);
    const g = starterGym('g1', 'kg');
    const writes = gymWrites(draftOf(g), settings, true);
    expect(writes.map((w) => w.table)).toEqual(['fit_gyms', 'fit_settings']);
    const next = (writes[1] as Extract<LocalWrite, { op: 'upsert' }>).row as typeof settings;
    expect(next.active_gym_id).toBe('g1');
    expect(gymWrites(draftOf(g), next, true).map((w) => w.table)).toEqual(['fit_gyms']);
    const off = gymWrites(draftOf(g), next, false);
    expect((off[1] as Extract<LocalWrite, { op: 'upsert' }>).row.active_gym_id).toBeNull();
    const del = deleteGymWrites('g1', next);
    expect(del[0]).toEqual({ table: 'fit_gyms', op: 'delete', id: 'g1' });
    expect((del[1] as Extract<LocalWrite, { op: 'upsert' }>).row.active_gym_id).toBeNull();
    expect(deleteGymWrites('g1', settings)).toHaveLength(1);
  });

  it('the active gym reaches Prefs only while it exists', () => {
    const g = noSmallPlates();
    const settings = { ...settingsBase(null), active_gym_id: g.id };
    expect(activeGym([g], settings)?.name).toBe('Basement');
    expect(prefsFrom(settings, [g])).toMatchObject({ gymId: g.id, gym: gymSpec(g) });
    expect(prefsFrom(settings, [])).toMatchObject({ gymId: null, gym: null });
  });
});

describe('the plate line', () => {
  it('shows how to load a barbell, "≈" when the gym can’t load it exactly', () => {
    const lb = gymSpec(starterGym('g', 'lb'));
    const bar = loaderFor(lb, { id: 'x', equipment: 'barbell' });
    expect(plateLine(bar, 225 / 2.20462)).toBe('45 + 2×(45, 45) lb');
    expect(plateLine(bar, 100)).toBe('≈ 45 + 2×(45, 35, 5, 2.5) lb');
    expect(plateLine(bar, 20.4116)).toBe('45 (empty bar) lb');
    expect(plateLine(bar, null)).toBeNull();
  });

  it('none for dumbbells, bands, or without a gym', () => {
    const kg = gymSpec(starterGym('g', 'kg'));
    expect(plateLine(loaderFor(kg, { id: 'x', equipment: 'dumbbell' }), 20)).toBeNull();
    expect(loaderFor(kg, { id: 'x', equipment: 'resistance_band' })).toBeNull();
    expect(loaderFor(null, { id: 'x', equipment: 'barbell' })).toBeNull();
  });
});

describe('Start and warm-ups with the active gym', () => {
  const withGym = (): LocalWrite[] => {
    const g = noSmallPlates();
    return [
      ...libraryAndRoutine().map((w): LocalWrite => {
        if (w.op !== 'upsert') return w;
        if (w.table === 'fit_settings') return { ...w, row: { ...w.row, active_gym_id: g.id } };
        if (w.table === 'fit_routine_exercises' && w.row.id === IDS.reBench) {
          const progression = {
            rule: 'linear',
            increment: 2.5,
            increment_unit: 'kg',
            stall_limit: 3,
            deload_percent: 10,
          };
          return { ...w, row: { ...w.row, progression } };
        }
        return w;
      }),
      { table: 'fit_gyms', op: 'upsert', row: { ...g } },
    ];
  };

  it('rounds the targets to what the gym loads, says so, and records the gym', async () => {
    const p = await workoutPhone(new ManualClock());
    await p.seed([...withGym(), ...lastWeeksBench()]);
    await p.live.load();
    expect(p.live.getSnapshot().gyms.map((g) => g.name)).toEqual(['Basement']);
    await p.live.startRoutine(IDS.routine);
    const s = p.live.getSnapshot().session!;
    expect(s.workout.gym_id).toBe('gym-basement');
    const bench = setsOf(s, exercisesOf(s)[0]!.id);
    // 100 + 2.5 can't load (no small plates): the next load is 110; 90 → 100.
    expect(bench.map((x) => [x.target_weight_kg, x.target_reason])).toEqual([
      [110, '+10 kg: hit 5/5/8 last time; rounded to 110 kg (next loadable)'],
      [110, '+10 kg: hit 5/5/8 last time; rounded to 110 kg (next loadable)'],
      [100, '+10 kg: hit 5/5/8 last time; rounded to 100 kg (next loadable)'],
    ]);

    // Warm-ups from the gym's bar, each a weight it loads: 40 % of 110 (44) → 40, 60 % (66) → 70, 80 % (88) → 90.
    await p.live.addWarmups(exercisesOf(s)[0]!.id);
    const after = p.live.getSnapshot().session!;
    const warmups = setsOf(after, exercisesOf(after)[0]!.id).filter((x) => x.type === 'warmup');
    expect(warmups.map((x) => [x.target_weight_kg, x.target_reps])).toEqual([
      [20, 10],
      [40, 5],
      [70, 3],
      [90, 2],
    ]);
  });

  it('without an active gym, the rounding step as before', async () => {
    const p = await workoutPhone(new ManualClock());
    await p.seed([
      ...withGym().map((w): LocalWrite =>
        w.op === 'upsert' && w.table === 'fit_settings'
          ? { ...w, row: { ...w.row, active_gym_id: null } }
          : w,
      ),
      ...lastWeeksBench(),
    ]);
    await p.live.load();
    await p.live.startRoutine(IDS.routine);
    const s = p.live.getSnapshot().session!;
    expect(s.workout.gym_id).toBeNull();
    expect(setsOf(s, exercisesOf(s)[0]!.id)[0]).toMatchObject({
      target_weight_kg: 102.5,
      target_reason: '+2.5 kg: hit 5/5/8 last time',
    });
  });
});
