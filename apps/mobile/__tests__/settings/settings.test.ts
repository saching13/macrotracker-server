import { DEFAULT_FITNESS_SETTINGS } from '@macrotracker/shared';
import { ManualClock } from '../../test/timers';
import { IDS, libraryAndRoutine, workoutPhone } from '../../test/workout';
import {
  goalText,
  parseGoal,
  settingsBase,
  settingsWrite,
  settingsWriter,
  warmupPresetOf,
  weightUnitPatch,
} from '../../src/settings/settings';
import { CARDIO_TYPE, DEFAULT_PREFS, moduleOn, pickable, prefsFrom } from '../../src/workout/types';
import type { LocalWrite } from '../../src/sync/types';
import type { LibraryExercise, SettingsRow } from '../../src/workout/types';

const row = (over: Partial<SettingsRow> = {}): SettingsRow => ({ ...settingsBase(null), ...over });

describe('settings writes', () => {
  it('an account without a row starts from the defaults', () => {
    expect(settingsBase(null)).toEqual({ id: 'me', ...DEFAULT_FITNESS_SETTINGS });
    expect(settingsWrite(null, { unit_distance: 'mi' })).toEqual({
      table: 'fit_settings',
      op: 'upsert',
      row: { id: 'me', ...DEFAULT_FITNESS_SETTINGS, unit_distance: 'mi' },
    });
  });

  it('modules merge: the one named changes, the rest stay', () => {
    const w = settingsWrite(row({ modules: { cardio: false, body: true } }), {
      modules: { progression: false },
    });
    expect(w).toMatchObject({ row: { modules: { cardio: false, body: true, progression: false } } });
  });

  it('refuses a goal whose low end is above its high end, and values out of range', () => {
    expect(() => settingsWrite(null, { goal_weight_min_kg: 90, goal_weight_max_kg: 80 })).toThrow('low end');
    expect(() => settingsWrite(row({ goal_weight_max_kg: 70 }), { goal_weight_min_kg: 75 })).toThrow(
      'low end',
    );
    expect(() => settingsWrite(null, { default_rest_seconds: -5 })).toThrow();
    expect(settingsWrite(null, { goal_weight_min_kg: 70, goal_weight_max_kg: 75 })).toMatchObject({
      row: { goal_weight_min_kg: 70, goal_weight_max_kg: 75 },
    });
  });

  it('switching to lb moves the rounding step into lb', () => {
    expect(weightUnitPatch(null, 'lb')).toEqual({
      unit_weight: 'lb',
      weight_step: 5,
      weight_step_unit: 'lb',
    });
    expect(
      weightUnitPatch(row({ unit_weight: 'kg', weight_step: 10, weight_step_unit: 'lb' }), 'lb'),
    ).toEqual({
      unit_weight: 'lb',
    });
  });

  it('goal weights are typed in the user’s unit and stored in kg', () => {
    expect(parseGoal('172.18', 'lb')).toBeCloseTo(78.1, 2);
    expect(goalText(parseGoal('172.18', 'lb'), 'lb')).toBe('172.2');
    expect(parseGoal(' ', 'kg')).toBeNull();
    expect(parseGoal('80,5', 'kg')).toBe(80.5);
    expect(() => parseGoal('heavy', 'kg')).toThrow('Enter a weight');
  });

  it('knows the warm-up presets', () => {
    expect(warmupPresetOf(null)?.key).toBe('default');
    expect(warmupPresetOf([])?.key).toBe('none');
    expect(warmupPresetOf([{ percent: 33, reps: 4 }])).toBeNull();
  });
});

describe('prefs and modules', () => {
  it('reads units, length and modules from the row; a missing module is on', () => {
    const p = prefsFrom(row({ unit_length: 'in', modules: { cardio: false }, goal_weight_min_kg: 70 }));
    expect(p).toMatchObject({ length: 'in', goalWeightKg: { min: 70, max: null } });
    expect(moduleOn(p, 'cardio')).toBe(false);
    expect(moduleOn(p, 'body')).toBe(true);
    expect(moduleOn(DEFAULT_PREFS, 'progression')).toBe(true);
  });

  it('the pickers leave cardio exercises out while cardio is off', () => {
    const ex = (id: string, type: LibraryExercise['type']) => [id, { id, type } as LibraryExercise] as const;
    const lib = new Map([ex('bike', CARDIO_TYPE), ex('bench', 'weight_reps')]);
    expect(pickable(lib, DEFAULT_PREFS)).toBe(lib);
    expect([...pickable(lib, { modules: { cardio: false } }).keys()]).toEqual(['bench']);
  });
});

describe('the settings writer', () => {
  it('writes one change at a time, each from the row as it then stands', async () => {
    let settings: SettingsRow | null = null;
    const saved: unknown[] = [];
    const live = {
      getSnapshot: () => ({ settings }),
      // A slow save: the row only changes once it's written and read back.
      save: async (writes: LocalWrite[]) => {
        await new Promise((r) => setTimeout(r, 5));
        const w = writes[0]!;
        if (w.op === 'upsert') settings = w.row as unknown as SettingsRow;
        saved.push(w);
      },
    };
    const write = settingsWriter(live);
    const a = write((r) => weightUnitPatch(r, 'lb'));
    const b = write({ modules: { cardio: false } });
    const bad = write({ goal_weight_min_kg: 90, goal_weight_max_kg: 80 });
    const c = write({ unit_length: 'in' });
    await Promise.all([a, b, c]);
    await expect(bad).rejects.toThrow('low end');
    expect(saved).toHaveLength(3);
    expect(settings).toMatchObject({
      unit_weight: 'lb',
      weight_step_unit: 'lb',
      unit_length: 'in',
      modules: { cardio: false },
    });
  });
});

describe('on the phone', () => {
  it('a settings change is written locally and the prefs follow', async () => {
    const p = await workoutPhone(new ManualClock());
    await p.seed(libraryAndRoutine());
    await p.live.load();
    const snap = () => p.live.getSnapshot();
    await p.live.save([settingsWrite(snap().settings, weightUnitPatch(snap().settings, 'lb'))]);
    await p.live.save([settingsWrite(snap().settings, { unit_length: 'in', default_rest_seconds: 120 })]);
    expect(snap().prefs).toMatchObject({
      unit: 'lb',
      length: 'in',
      step: { step: 5, stepUnit: 'lb' },
      defaultRestSeconds: 120,
    });
    const stored = (await p.rows('fit_settings')) as SettingsRow[];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: 'me',
      unit_weight: 'lb',
      unit_length: 'in',
      default_rest_seconds: 120,
    });
    // Turning progression off: Start uses the routine's own targets.
    await p.live.save([settingsWrite(snap().settings, { modules: { progression: false } })]);
    expect(moduleOn(snap().prefs, 'progression')).toBe(false);
    await p.live.startRoutine(IDS.routine);
    expect(snap().session!.sets[0]!.target_reason).toBe('Routine target');
  });
});
