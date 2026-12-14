import {
  clock,
  distanceUnit,
  fieldToMeters,
  metersToField,
  parseClock,
  parseNumber,
  parseRir,
  parseRpe,
  readCell,
  setSummary,
  weightText,
} from '../../src/workout/fields';
import { adjustRest, restDone, restProgress, restRemaining, startRest } from '../../src/workout/rest';
import { applyWrites, finishWorkout, quickStart, emptySet } from '../../src/workout/session';

describe('rest timer arithmetic', () => {
  const t0 = Date.parse('2026-12-01T08:00:00Z');

  it('is computed from the stored end time, so time in the background counts', () => {
    const t = startRest('w', 's', 120, t0);
    expect(restRemaining(t, t0)).toBe(120);
    // The app was suspended for 100 s: no tick ran, and it still knows.
    expect(restRemaining(t, t0 + 100_000)).toBe(20);
    expect(restRemaining(t, t0 + 100_400)).toBe(20); // rounds up: never shows 0 early
    expect(restDone(t, t0 + 119_999)).toBe(false);
    expect(restDone(t, t0 + 120_000)).toBe(true);
    expect(restRemaining(t, t0 + 500_000)).toBe(0);
    expect(restProgress(t, t0 + 60_000)).toBe(0.5);
  });

  it('±15 s moves the end; it never ends before now', () => {
    const t = startRest('w', 's', 20, t0);
    expect(restRemaining(adjustRest(t, 15, t0), t0)).toBe(35);
    expect(restRemaining(adjustRest(t, -15, t0 + 10_000), t0 + 10_000)).toBe(0);
  });
});

describe('formatting', () => {
  it('shows sets compactly in the user unit', () => {
    const v = { weight_kg: 100, reps: 8, duration_s: null, distance_m: null };
    expect(setSummary(v, 'weight_reps', 'kg')).toBe('100 kg × 8');
    expect(setSummary(v, 'weight_reps', 'lb')).toBe('220.46 lb × 8');
    expect(setSummary({ ...v, weight_kg: 10 }, 'bodyweight_reps', 'kg')).toBe('+10 kg × 8');
    expect(setSummary({ ...v, weight_kg: null }, 'bodyweight_reps', 'kg')).toBe('8 reps');
    expect(
      setSummary({ weight_kg: null, reps: null, duration_s: 75, distance_m: null }, 'duration', 'kg'),
    ).toBe('1:15');
    expect(
      setSummary(
        { weight_kg: 40, reps: null, duration_s: null, distance_m: 20 },
        'short_distance_weight',
        'kg',
      ),
    ).toBe('40 kg · 20 m');
    expect(
      setSummary({ weight_kg: null, reps: null, duration_s: null, distance_m: null }, 'weight_reps', 'kg'),
    ).toBeNull();
  });

  it('cardio distances follow the distance unit; short ones stay in meters', () => {
    const run = { weight_kg: null, reps: null, duration_s: 1500, distance_m: 5000 };
    expect(setSummary(run, 'distance_duration', 'kg', 'km')).toBe('5 km · 25:00');
    expect(setSummary(run, 'distance_duration', 'kg', 'mi')).toBe('3.107 mi · 25:00');
    expect(distanceUnit('distance_duration', 'mi')).toBe('mi');
    expect(distanceUnit('short_distance_weight', 'mi')).toBe('m');
    expect(metersToField(1609.344, 'distance_duration', 'mi')).toBe('1');
    expect(fieldToMeters(3.1, 'distance_duration', 'mi')).toBeCloseTo(4988.9664, 4);
    expect(fieldToMeters(5, 'distance_duration', 'km')).toBe(5000);
    expect(fieldToMeters(20, 'short_distance_weight', 'mi')).toBe(20);
  });

  it('a typed cell is cleared, a value, or a typo (undefined: keep the old value)', () => {
    expect(readCell('  ', parseNumber)).toBeNull();
    expect(readCell('82,5', parseNumber)).toBe(82.5);
    expect(readCell('8o', parseNumber)).toBeUndefined();
    expect(readCell('-5', parseNumber)).toBeUndefined();
    expect(readCell('12', parseRpe)).toBeUndefined();
    expect(readCell('11', parseRir)).toBeUndefined();
    expect(readCell('1:x', parseClock)).toBeUndefined();
    expect(readCell('0', parseRir)).toBe(0);
  });

  it('a lb weight typed in round-trips through kg', () => {
    expect(weightText(185 / 2.20462, 'lb')).toBe('185');
  });

  it('reads times and RPE', () => {
    expect(parseClock('1:30')).toBe(90);
    expect(parseClock('90')).toBe(90);
    expect(parseClock('1:02:03')).toBe(3723);
    expect(parseClock('x')).toBeNull();
    expect(clock(3723)).toBe('1:02:03');
    expect(parseRpe('7.7')).toBe(7.5);
    expect(parseRpe('11')).toBeNull();
    expect(parseRpe('')).toBeNull();
  });
});

describe('finishing', () => {
  it('never ends before it started (a clock that went back)', () => {
    const start = Date.parse('2026-12-01T08:00:00Z');
    const { session, writes } = quickStart({
      id: 'w',
      title: 'Morning workout',
      startedAt: start,
      localDate: '2026-12-01',
    });
    const s = applyWrites(session, writes);
    const out = finishWorkout(s, { endedAt: start - 60_000, title: '', notes: '  ' });
    expect(out.at(-1)).toMatchObject({
      op: 'upsert',
      row: { ended_at: '2026-12-01T08:00:00.000Z', title: 'Morning workout', notes: null },
    });
  });

  it('applyWrites ignores rows of other workouts', () => {
    const { session } = quickStart({ id: 'w', title: 'T', startedAt: 0, localDate: '2026-12-01' });
    const s = applyWrites(session, [
      { table: 'fit_workout_sets', op: 'upsert', row: { ...emptySet('x', 'not-mine', 0) } },
    ]);
    expect(s.sets).toEqual([]);
  });
});
