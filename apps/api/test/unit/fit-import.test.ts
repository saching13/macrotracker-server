import { readFileSync } from 'node:fs';
import type { FitExercise } from '@macrotracker/shared';
import { describe, expect, it } from 'vitest';
import { buildCatalog, type SourceExercise } from '../../scripts/fit-catalog.js';
import {
  Matcher,
  csvRecords,
  exactKey,
  formatCsv,
  parseCsv,
  parseDuration,
  parseTime,
  resolve,
  rpe,
} from '../../src/services/fitness-import/common.js';
import { fromFitNotes } from '../../src/services/fitness-import/fitnotes.js';
import { fromHevyApi, fromHevyCsv, type HevyDump } from '../../src/services/fitness-import/hevy.js';
import { planBatches } from '../../src/services/fitness-import/index.js';
import { fromStrong } from '../../src/services/fitness-import/strong.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../../fixtures/fitness/${name}`, import.meta.url), 'utf8');

const catalog = buildCatalog(JSON.parse(fixture('free-exercise-db/exercises.json')) as SourceExercise[]);
const library: FitExercise[] = catalog.map((c) => ({
  ...c,
  notes: null,
  pinned_note: null,
  warmup_scheme: null,
  source: 'catalog',
  is_custom: false,
  catalog_id: c.id,
  archived: false,
}));
const matcher = new Matcher(library);
const match = (title: string, equipment: FitExercise['equipment'] | null = null) =>
  matcher.match({ ids: [], title, equipment })?.id ?? null;

describe('import CSV reading', () => {
  it('reads quotes, doubled quotes, newlines in fields, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,b,c\r\n1,"x, ""y""","multi\nline"\r\n\r\n2,,\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', 'x, "y"', 'multi\nline'],
      ['2', '', ''],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('guards text against spreadsheet formulas, and the Hevy CSV reader takes the guard off', () => {
    const values = ['=SUM(A1)', '+1', '-5 kg drop', '@home', '\tx', "'=already", "'plain", 'ok'];
    const text = formatCsv(
      ['v', 'n'],
      values.map((v) => ({ v, n: -5 })),
    );
    const raw = parseCsv(text).slice(1);
    expect(raw.map((r) => r[0])).toEqual([
      "'=SUM(A1)",
      "'+1",
      "'-5 kg drop",
      "'@home",
      "'\tx",
      "''=already",
      "'plain",
      'ok',
    ]);
    // Numbers aren't text a spreadsheet would run.
    expect(raw.every((r) => r[1] === '-5')).toBe(true);
    const back = csvRecords(text, { unescapeFormulas: true }).rows.map((r) => r.v);
    expect(back).toEqual(values);
  });

  it('writes what it reads', () => {
    const rows = [
      { a: 'x, "y"', b: 1.5, c: null },
      { a: ' padded', b: 0, c: 'line\nbreak' },
    ];
    const text = formatCsv(['a', 'b', 'c'], rows);
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c'],
      ['x, "y"', '1.5', ''],
      [' padded', '0', 'line\nbreak'],
    ]);
  });
});

describe('import times', () => {
  it('reads wall-clock times in the zone, across DST', () => {
    expect(parseTime('5 Jan 2026, 18:00', 'America/New_York')).toEqual({
      at: new Date('2026-01-05T23:00:00Z'),
      localDate: '2026-01-05',
    });
    expect(parseTime('2026-07-05 18:00:00', 'America/New_York')!.at).toEqual(
      new Date('2026-07-05T22:00:00Z'),
    );
    expect(parseTime('2026-03-08 02:30', 'America/New_York')!.at.toISOString()).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    expect(parseTime('2026-01-05', 'Asia/Kolkata')!.at).toEqual(new Date('2026-01-04T18:30:00Z'));
  });

  it('keeps an explicit offset, and refuses junk', () => {
    expect(parseTime('2026-01-05T23:30:00-05:00', 'UTC')).toEqual({
      at: new Date('2026-01-06T04:30:00Z'),
      localDate: '2026-01-05',
    });
    for (const bad of ['', 'not a date', '2026-02-30 10:00', '2026-13-01', '31 Foo 2026, 10:00']) {
      expect(parseTime(bad, 'UTC'), bad).toBeNull();
    }
  });

  it('reads durations', () => {
    expect(parseDuration('1h 5m')).toBe(3900);
    expect(parseDuration('45m')).toBe(2700);
    expect(parseDuration('0:20:00')).toBe(1200);
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('')).toBeNull();
  });

  it('snaps RPE to half steps and drops what is out of range', () => {
    expect([rpe(7.3), rpe(8.5), rpe('9'), rpe(5), rpe(11), rpe(null)]).toEqual([
      7.5,
      8.5,
      9,
      null,
      null,
      null,
    ]);
  });
});

describe('exercise matching', () => {
  it('ignores case, punctuation, word order, plurals and abbreviations', () => {
    expect(exactKey('Bench Press (Dumbbell)')).toBe(exactKey('dumbbell bench-presses'));
    expect(match('DB Bench')).toBe('Dumbbell_Bench_Press');
    expect(match('Bench Press (Barbell)')).toBe('Barbell_Bench_Press_-_Medium_Grip');
    expect(match('Flat Barbell Bench Press')).toBe('Barbell_Bench_Press_-_Medium_Grip');
    expect(match('Pull Up')).toBe('Pullups');
    expect(match('pull-ups')).toBe('Pullups');
    expect(match('Lat Pulldown (Cable)')).toBe('Wide-Grip_Lat_Pulldown');
    expect(match('OHP (Barbell)')).toBe('Standing_Military_Press');
    expect(match('Running (Treadmill)')).toBe('Running_Treadmill');
    expect(match('Seated Row (Cable)')).toBe('Seated_Cable_Rows');
  });

  it('leaves made-up and ambiguous names unmatched', () => {
    expect(match('Landmine Twist')).toBeNull();
    expect(match('Hanging Knee Raise Twisty')).toBeNull();
    expect(match('--')).toBeNull();
  });

  it("prefers the account's own exercises and names", () => {
    const mine: FitExercise = {
      ...library.find((x) => x.id === 'Dumbbell_Bench_Press')!,
      id: 'my-db-bench',
      title: 'DB Bench',
      aliases: ['Lazy Bench'],
      is_custom: true,
      source: 'custom',
      catalog_id: null,
    };
    const m = new Matcher([...library, mine]);
    expect(m.match({ ids: [], title: 'db bench', equipment: null })?.id).toBe('my-db-bench');
    expect(m.match({ ids: [], title: 'Lazy Bench', equipment: null })).toMatchObject({
      id: 'my-db-bench',
      how: 'title',
    });
    expect(m.match({ ids: ['my-db-bench'], title: 'Anything', equipment: null })?.how).toBe('id');
  });

  it('skips archived exercises: custom ones by id and name, catalog ones by name', () => {
    const gone: FitExercise = {
      ...library.find((x) => x.id === 'Dumbbell_Bench_Press')!,
      id: 'old-import',
      title: 'Landmine Twist',
      aliases: [],
      is_custom: true,
      source: 'hevy',
      catalog_id: null,
      archived: true,
    };
    const archivedPullups = { ...library.find((x) => x.id === 'Pullups')!, archived: true };
    const m = new Matcher([...library.filter((x) => x.id !== 'Pullups'), archivedPullups, gone]);
    expect(m.match({ ids: ['old-import'], title: 'Landmine Twist', equipment: null })).toBeNull();
    expect(m.match({ ids: [], title: 'Pull Up', equipment: null })).toBeNull();
    // Our export's catalog ids still match, archived or not.
    expect(m.match({ ids: ['Pullups'], title: 'Pull Up', equipment: null })?.how).toBe('id');
  });
});

describe('import parsers', () => {
  const dump = JSON.parse(fixture('import/hevy-api.json')) as HevyDump;

  it('reads the Hevy API data, with ids derived from Hevy’s', () => {
    const data = fromHevyApi(dump, 'America/New_York');
    expect(data.workouts).toHaveLength(12);
    expect(data.routines).toHaveLength(2);
    expect(data.folders).toHaveLength(1);
    expect(data.body).toHaveLength(3);
    expect(data.routines[0]!.folder_id).toBe(data.folders[0]!.id);
    // 23:30 local on Jan 31 in New York is Feb 1 in UTC: the local date is the 31st.
    expect(data.workouts[11]!.local_date).toBe('2026-01-31');
    const first = data.workouts[0]!;
    expect(first.routine_id).toBe(data.routines[0]!.id);
    expect(first.exercises[1]!.sets[0]!.rpe).toBe(7.5);
    expect(first.exercises[2]!.superset_group).toBe(0);
    // Same input, same ids.
    expect(fromHevyApi(dump, 'America/New_York').workouts.map((w) => w.id)).toEqual(
      data.workouts.map((w) => w.id),
    );
    const keys = data.exercises.map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
    const resolved = resolve(data, matcher, {});
    const unmatched = resolved.exercises.filter((x) => !x.exercise_id).map((x) => x.title);
    expect(unmatched.sort()).toEqual(['Cable Crunch Kneeling Thing', 'Landmine Twist']);
  });

  it('plans small batches whose rows the synced tables take', () => {
    const data = fromHevyApi(dump, 'UTC');
    const plan = planBatches(data, resolve(data, matcher, {}));
    expect(plan.map((b) => b.step)).toEqual([
      'exercises',
      'routines',
      'routines',
      'workouts',
      'body',
      'weights',
    ]);
    expect(data.warnings).toEqual([]);
    expect(plan.at(-1)!.weights).toHaveLength(3);
    const workouts = plan.find((b) => b.step === 'workouts')!.batch.workouts!;
    expect(workouts).toHaveLength(12);
  });

  it('reads a Hevy CSV, keeping repeated exercises apart and skipping bad rows', () => {
    const data = fromHevyCsv(fixture('import/hevy.csv'), 'Europe/London');
    expect(data.workouts.map((w) => w.title)).toEqual(['Push Day', 'Legs']);
    expect(data.warnings).toHaveLength(1);
    const push = data.workouts[0]!;
    expect(push.started_at).toBe('2026-01-05T18:00:00.000Z');
    expect(push.ended_at).toBe('2026-01-05T19:05:00.000Z');
    expect(push.exercises.map((e) => e.title)).toEqual([
      'Bench Press (Barbell)',
      'Overhead Press (Barbell)',
      'Bicep Curl (Dumbbell)',
      'Landmine Twist',
      'Bench Press (Barbell)',
    ]);
    expect(push.exercises[0]!.id).not.toBe(push.exercises[4]!.id);
    expect(push.exercises[1]!.notes).toBe('Felt strong, "really"');
    const legs = data.workouts[1]!;
    expect(legs.exercises.find((e) => e.title === 'Treadmill')!.sets[0]).toMatchObject({
      distance_m: 2500.5,
      duration_s: 900,
    });
  });

  it('reads a Hevy CSV row without an exercise or a set as no exercise or set, and decimal commas', () => {
    const csv = [
      'title,start_time,exercise_title,set_index,set_type,weight_kg,weight_lbs,reps,distance_km,distance_miles,set_id',
      'Empty,2026-01-05 10:00,,,,,,,,,',
      'No sets,2026-01-06 10:00,Plank,,,,,,,,',
      'Commas,2026-01-07 10:00,Curl,0,normal,,"22,5",10,,,',
      'Commas,2026-01-07 10:00,Run,0,normal,,,,"2,5",,',
      'Commas,2026-01-07 10:00,Walk,0,normal,,,,,"1,5",',
    ].join('\n');
    const data = fromHevyCsv(csv, 'UTC');
    expect(data.warnings).toEqual([]);
    expect(data.workouts.map((w) => [w.title, w.exercises.length])).toEqual([
      ['Empty', 0],
      ['No sets', 1],
      ['Commas', 3],
    ]);
    expect(data.workouts[1]!.exercises[0]!.sets).toEqual([]);
    const [curl, run, walk] = data.workouts[2]!.exercises.map((e) => e.sets[0]!);
    expect(curl!.weight_kg).toBeCloseTo(22.5 * 0.45359237, 6);
    expect(run!.distance_m).toBe(2500);
    expect(walk!.distance_m).toBeCloseTo(1.5 * 1609.344, 6);
    expect(data.exercises.map((x) => x.title)).toEqual(['Plank', 'Curl', 'Run', 'Walk']);
  });

  it('reads distances in feet and yards, and leaves out units it does not know', () => {
    const csv = [
      'Date;Workout Name;Exercise Name;Set Order;Weight;Weight Unit;Reps;RPE;Distance;Distance Unit;Seconds;Notes;Workout Notes;Workout Duration',
      '2026-01-06 07:30:00;Carry;Sled Push;1;100;kg;0;;100;ft;0;;;30m',
      '2026-01-06 07:30:00;Carry;Farmer Walk;1;40;kg;0;;50;yards;0;;;30m',
      '2026-01-06 07:30:00;Carry;Rowing;1;0;kg;0;;3;furlongs;600;;;30m',
    ].join('\n');
    const data = fromStrong(csv, 'UTC', { weightUnit: 'kg', distanceUnit: 'km' });
    const sets = data.workouts[0]!.exercises.map((e) => e.sets[0]!);
    expect(sets[0]!.distance_m).toBeCloseTo(30.48, 6);
    expect(sets[1]!.distance_m).toBeCloseTo(45.72, 6);
    expect(sets[2]).toMatchObject({ distance_m: null, duration_s: 600 });
    expect(data.warnings).toEqual([
      'line 4: distance unit "furlongs" isn\'t km, mi, m, yd or ft; distance left out',
    ]);
  });

  it('leaves out rows their table would not take, with a warning each, and archives replaced imports last', () => {
    const data = fromHevyApi(dump, 'UTC');
    data.body.push({ date: '2024-02-30', weight_kg: 80, bf_percent: null, lean_mass_kg: null });
    data.workouts[0]!.local_date = '2024-02-30';
    const twist = data.exercises.find((x) => x.title === 'Landmine Twist')!;
    const warnings: string[] = [];
    const plan = planBatches(data, resolve(data, matcher, { [twist.key]: 'Russian_Twist' }), warnings);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/^workout .* on 2024-02-30: local_date: .*; left out$/);
    expect(warnings[1]).toMatch(/^weight on 2024-02-30: local_date: .*; left out$/);
    expect(plan.find((b) => b.step === 'workouts')!.batch.workouts).toHaveLength(11);
    expect(plan.find((b) => b.step === 'weights')!.weights).toHaveLength(3);
    expect(plan.at(-1)).toMatchObject({ step: 'archive', archive: [twist.custom_id] });
  });

  it('reads a Strong CSV in pounds, skipping rest timers', () => {
    const data = fromStrong(fixture('import/strong.csv'), 'UTC', { weightUnit: 'lb', distanceUnit: 'km' });
    const upper = data.workouts[0]!;
    expect(upper.ended_at).toBe('2026-01-06T08:35:00.000Z');
    const bench = upper.exercises[0]!;
    expect(bench.sets.map((x) => x.type)).toEqual(['warmup', 'normal', 'normal']);
    expect(bench.sets[1]!.weight_kg).toBeCloseTo(83.91459, 4);
    expect(bench.notes).toBe('Pause reps');
    const run = data.workouts[1]!.exercises[0]!.sets[0]!;
    expect(run).toMatchObject({ distance_m: 5000, duration_s: 1800, weight_kg: null, reps: null });
    const matched = resolve(data, matcher, {}).exercises;
    expect(Object.fromEntries(matched.map((x) => [x.title, x.exercise_id]))).toEqual({
      'Bench Press (Barbell)': 'Barbell_Bench_Press_-_Medium_Grip',
      'DB Bench': 'Dumbbell_Bench_Press',
      'Seated Row (Cable)': 'Seated_Cable_Rows',
      'Hanging Knee Raise Twisty': null,
      'Running (Treadmill)': 'Running_Treadmill',
      Plank: 'Plank',
    });
  });

  it('reads a FitNotes CSV: one workout a day', () => {
    const data = fromFitNotes(fixture('import/fitnotes.csv'), 'UTC');
    expect(data.workouts.map((w) => [w.local_date, w.exercises.length])).toEqual([
      ['2026-01-07', 2],
      ['2026-01-09', 3],
    ]);
    const tread = data.workouts[1]!.exercises[0]!.sets[0]!;
    expect(tread).toMatchObject({ distance_m: 3200, duration_s: 1200, weight_kg: null, reps: null });
    const carry = data.workouts[1]!.exercises[1]!.sets[0]!;
    expect(carry).toMatchObject({ weight_kg: 60, reps: null, distance_m: 40 });
    const custom = data.exercises.find((x) => x.title === 'Zercher Carry Shuffle')!;
    expect(custom).toMatchObject({ primary_muscle: 'quadriceps', type: 'short_distance_weight' });
  });
});
